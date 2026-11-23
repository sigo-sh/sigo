// @vitest-environment jsdom
// 真 `useDmInbox` / `useSocialSettings` 跑在 fake Social runtime 上（ADR-0323 §5）：收件箱 WS 换成可手动推帧的假传输。
// 桌面私信系统通知（SIGLA-2143）：收件箱行快照驱动——对方新消息弹「名字 + 预览」、读过撤掉、角标 = Chats 角标。
import { StrictMode, useState, useSyncExternalStore, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { RemovableAgentKeyStorage } from "@sigla/account";
import type { ConversationSummary } from "@sigla/conversation-store";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import {
  socialRuntimeSlot,
  type GroupInboxEntryView,
  type GroupInboxMentionView,
  type InboxEntryView,
} from "@sigla/social";
import { DM_MUTE_FOREVER_UNTIL } from "@sigla/social/shell";
import { createTestSocialRuntime } from "@sigla/social/testing";
import {
  createTestUserRuntime,
  testUserProfile,
  TestUserRuntimeProvider,
} from "@sigla/users/testing";

import { WEB_CONNECT_AUTH_PORT } from "@/platform/bot/connectAuthWindow";
import { render } from "@/platform/i18n/renderWithI18n.fixture";
import {
  configureShellAdapter,
  type SystemNotifications,
} from "@/platform/shell-adapter/shellAdapter";

import { DmSystemNotifications } from "./DmSystemNotifications";

const state = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  return {
    primary: [] as InboxEntryView[],
    groups: [] as GroupInboxEntryView[],
    preview: true,
    peerName: "@alice",
    conversations: [] as ConversationSummary[],
    version: 0,
    listeners,
    /** 收件箱 WS 推来一帧：真实 hook 经 useSyncExternalStore 触发重渲，替身同样。 */
    emit() {
      this.version += 1;
      for (const listener of listeners) listener();
    },
  };
});

function useStateVersion() {
  return useSyncExternalStore(
    (listener) => {
      state.listeners.add(listener);
      return () => state.listeners.delete(listener);
    },
    () => state.version,
  );
}

vi.mock("@/platform/social/useDmPeer", () => ({
  useDmPeer: () => {
    useStateVersion();
    return { name: state.peerName };
  },
}));
vi.mock("@/platform/bot/useBotOwnerSession", () => ({
  useBotOwnerSession: () => ({ session: { userId: "me" } }),
}));
vi.mock("@/platform/conversation/useConversationList", () => ({
  useConversationList: () => {
    useStateVersion();
    return { conversations: state.conversations, isLoading: false };
  },
}));

const agentKeyStorage: RemovableAgentKeyStorage = {
  get: () => Promise.resolve(undefined),
  update: (_key, updater) => Promise.resolve(updater(undefined)),
  remove: () => Promise.resolve(),
};
const conversationId = "dm_" + "a".repeat(52);

// 假收件箱传输：每次 `emit()` 把当前 `state.primary` / `state.groups` 作为全量快照推给所有已开的连接（reset 帧整表替换）。
const sinks = new Set<{
  onFrame: (frame: {
    type: "sigla_inbox_sync";
    mode: "reset";
    rev: number;
    entries: InboxEntryView[];
    groups: { groupId: string; entry: GroupInboxEntryView; rev: number }[];
  }) => void;
  onConnected: (connected: boolean) => void;
}>();
let rev = 0;
function snapshot() {
  rev += 1;
  return {
    type: "sigla_inbox_sync" as const,
    mode: "reset" as const,
    rev,
    entries: state.primary,
    groups: state.groups.map((entry) => ({ groupId: entry.groupId, entry, rev: entry.rev })),
  };
}
/** 收件箱 WS 推来一帧（同时通知仍用替身的会话列表 / 对方名字）。 */
function emit() {
  for (const sink of sinks) sink.onFrame(snapshot());
  state.emit();
}

// 真 `useDmSession` 跑在假资料会话上（本人 me）。
const users = createTestUserRuntime({ profile: testUserProfile({ userId: "me" }) });

function Providers({ children }: { readonly children: ReactNode }) {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  );
  return (
    <QueryClientProvider client={client}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
          bindRuntime(
            socialRuntimeSlot,
            createTestSocialRuntime({
              dm: {
                http: {
                  settings: () =>
                    Promise.resolve({
                      dmPolicy: "everyone",
                      readReceipts: true,
                      dmPushPreview: state.preview,
                      groupInvitePolicy: "everyone",
                    }),
                },
                inbox: {
                  open: (_since, sink) => {
                    sinks.add(sink as never);
                    sink.onConnected(true);
                    sink.onFrame(snapshot());
                    return {
                      close: () => void sinks.delete(sink as never),
                      // 本用例不发列表操作：收件箱 RPC 的结果按方法定型（契约派生），替身直接拒。
                      request: () => Promise.reject(new Error("inbox rpc unused in this test")),
                    };
                  },
                },
              },
            }),
          ),
        ]}
      >
        <TestUserRuntimeProvider runtime={users}>{children}</TestUserRuntimeProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}

/** 等设置查询与首帧快照落定。 */
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

function entry(overrides: Partial<InboxEntryView> = {}): InboxEntryView {
  return {
    conversationId,
    kind: "dm",
    peerId: "alice",
    version: 1,
    lastSeq: 1,
    lastMessageId: "m1",
    lastSenderId: "alice",
    preview: "old",
    lastMessageAt: "2020-01-01T00:00:00.000Z",
    lastMessageUnsent: false,
    readSeq: 0,
    unreadCount: 1,
    folder: "primary",
    requestSignal: null,
    pinnedAt: null,
    mutedUntil: null,
    hiddenAt: null,
    rev: 1,
    ...overrides,
  };
}

describe("DmSystemNotifications", () => {
  let notifications: {
    show: ReturnType<typeof vi.fn<SystemNotifications["show"]>>;
    dismiss: ReturnType<typeof vi.fn<SystemNotifications["dismiss"]>>;
    setBadgeCount: ReturnType<typeof vi.fn<SystemNotifications["setBadgeCount"]>>;
    onActivate: SystemNotifications["onActivate"];
  };

  beforeEach(() => {
    state.primary = [entry()];
    state.groups = [];
    state.preview = true;
    state.peerName = "@alice";
    state.conversations = [];
    notifications = {
      show: vi.fn<SystemNotifications["show"]>(),
      dismiss: vi.fn<SystemNotifications["dismiss"]>(),
      setBadgeCount: vi.fn<SystemNotifications["setBadgeCount"]>(),
      onActivate: () => () => undefined,
    };
    configureShellAdapter({
      clientAppVersion: () => ({ platform: "desktop", version: "1.0.0" }),
      pairingClient: "desktop",
      agentKeyStorage,
      titleBar: null,
      systemNotifications: notifications,
      deepLinks: null,
      appUpdates: null,
      securityNotices: null,
      desktopNode: null,
      connectAuth: WEB_CONNECT_AUTH_PORT,
    });
  });

  it("冷启动的旧未读不补弹；之后对方的新消息弹名字 + 预览、出声、每会话一条", async () => {
    render(<DmSystemNotifications />, { wrapper: Providers });
    await settle();
    expect(notifications.show).not.toHaveBeenCalled();
    state.primary = [entry({ version: 2, lastSeq: 2, preview: "gm", unreadCount: 2 })];
    act(() => emit());
    expect(notifications.show.mock.calls).toEqual([
      [
        {
          title: "@alice",
          body: "gm",
          route: "/messages/alice",
          id: conversationId,
          silent: false,
        },
      ],
    ]);
  });

  it("新会话第一条到时对方名字还没取到：等名字到了再弹，不先弹产品名", async () => {
    state.primary = [];
    state.peerName = "";
    render(<DmSystemNotifications />, { wrapper: Providers });
    await settle();
    state.primary = [entry({ lastMessageAt: new Date().toISOString(), preview: "hi" })];
    act(() => emit());
    expect(notifications.show).not.toHaveBeenCalled();
    state.peerName = "@alice";
    act(() => emit());
    expect(notifications.show.mock.calls).toEqual([
      [expect.objectContaining({ title: "@alice", body: "hi", id: conversationId })],
    ]);
  });

  it("开发态 StrictMode 先撤再跑挂载 effect：新会话第一条最后仍是弹着的", async () => {
    state.primary = [];
    render(
      <StrictMode>
        <DmSystemNotifications />
      </StrictMode>,
      { wrapper: Providers },
    );
    await settle();
    state.primary = [entry({ lastMessageAt: new Date().toISOString(), preview: "hi" })];
    act(() => emit());
    const order = [
      ...notifications.show.mock.invocationCallOrder.map((n) => ({ n, op: "show" })),
      ...notifications.dismiss.mock.invocationCallOrder.map((n) => ({ n, op: "dismiss" })),
    ].sort((a, b) => a.n - b.n);
    expect(order.at(-1)?.op).toBe("show");
  });

  it("关了预览：正文换成 New message；静音会话不弹", async () => {
    state.preview = false;
    render(<DmSystemNotifications />, { wrapper: Providers });
    await settle();
    state.primary = [entry({ version: 2, lastSeq: 2, preview: "secret" })];
    act(() => emit());
    expect(notifications.show.mock.calls[0]?.[0]).toMatchObject({ body: "New message" });
    state.primary = [
      entry({ version: 3, lastSeq: 3, mutedUntil: DM_MUTE_FOREVER_UNTIL, preview: "x" }),
    ];
    act(() => emit());
    expect(notifications.show).toHaveBeenCalledOnce();
  });

  it("会话离开主列表（静音 / 隐藏 / 分区变了）：撤掉它已弹的通知", async () => {
    render(<DmSystemNotifications />, { wrapper: Providers });
    await settle();
    state.primary = [];
    act(() => emit());
    expect(notifications.dismiss).toHaveBeenCalledWith(conversationId);
  });

  it("任一设备读过：撤掉这条会话的通知；角标跟 Chats 角标同一个数", async () => {
    state.conversations = [
      {
        source: "dm",
        id: conversationId,
        title: "alice",
        avatar: { kind: "preset", key: "" },
        lastMessageAt: null,
        activityAt: null,
        preview: null,
        unreadCount: 2,
        mentionCount: 0,
        pinnedAt: null,
        notify: "all",
        folder: "primary",
        state: "active",
      },
    ];
    render(<DmSystemNotifications />, { wrapper: Providers });
    await settle();
    expect(notifications.setBadgeCount).toHaveBeenLastCalledWith(2);
    state.primary = [entry({ version: 2, readSeq: 1, unreadCount: 0 })];
    state.conversations = [];
    act(() => emit());
    expect(notifications.dismiss).toHaveBeenCalledWith(conversationId);
    expect(notifications.setBadgeCount).toHaveBeenLastCalledWith(0);
  });

  describe("群里被 @ / 被回复（SIGLA-2293）", () => {
    const groupId = "grp_01M73S0TB13BPB3FB6439319NA";

    function mention(overrides: Partial<GroupInboxMentionView> = {}): GroupInboxMentionView {
      return {
        channelId: "ch_01M73S0TB13BPB3FB6439319NB",
        seq: 3,
        messageId: "01M73S5YMRF03HNJTTB2V1H674",
        senderId: "alice",
        kind: "mention",
        preview: "@me check funding",
        at: new Date().toISOString(),
        ...overrides,
      };
    }

    function group(overrides: Partial<GroupInboxEntryView> = {}): GroupInboxEntryView {
      return {
        groupId,
        name: "Mention desk",
        role: "member",
        visibility: "public",
        joinedAt: "2026-11-10T00:00:00.000Z",
        archivedAt: null,
        notify: "mentions",
        pinnedAt: null,
        reads: [{ channelId: "ch_01M73S0TB13BPB3FB6439319NB", readSeq: 1 }],
        lastReadAt: null,
        mutedUntil: null,
        mentions: [],
        lastMentionAt: null,
        version: 1,
        rev: 1,
        ...overrides,
      };
    }

    it("提及到达弹「群名 + 谁: 预览」，读过（提及从条目里消失）就撤", async () => {
      state.primary = [];
      state.groups = [group()];
      render(<DmSystemNotifications />, { wrapper: Providers });
      await settle();
      state.groups = [group({ mentions: [mention()] })];
      act(() => emit());
      expect(notifications.show).toHaveBeenCalledWith({
        title: "Mention desk",
        body: "@alice: @me check funding",
        route: `/groups/${groupId}`,
        id: "01M73S5YMRF03HNJTTB2V1H674",
        silent: false,
      });
      state.groups = [group()];
      act(() => emit());
      expect(notifications.dismiss).toHaveBeenCalledWith("01M73S5YMRF03HNJTTB2V1H674");
    });

    it("通知级别 none / 限时静音中 / 冷启动的旧提及：不弹", async () => {
      state.primary = [];
      state.groups = [
        group({
          mentions: [mention({ at: "2020-01-01T00:00:00.000Z", messageId: "OLD" })],
        }),
      ];
      render(<DmSystemNotifications />, { wrapper: Providers });
      await settle();
      state.groups = [group({ notify: "none", mentions: [mention({ messageId: "A" })] })];
      act(() => emit());
      state.groups = [
        group({
          mutedUntil: new Date(Date.now() + 3_600_000).toISOString(),
          mentions: [mention({ messageId: "B" })],
        }),
      ];
      act(() => emit());
      expect(notifications.show).not.toHaveBeenCalled();
    });
  });
});
