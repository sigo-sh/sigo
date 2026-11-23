// 交易页 Chat 页签（ADR-0284 §1 §3 §7，SIGLA-2299）：虚群加入即落地并进群页、被封禁者点加入被拒、
// 成员态从收件箱条目合成（打开 + @ 数）；照稿（SIGLA-2319）归档只读只给 Open、屏蔽者折叠、图片给 Photo 占位。
// 预览的拉取闸在 headless hook 的测试里钉，这里只钉壳的行为。
import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import {
  socialRuntimeSlot,
  type GroupInboxEntryView,
  type GroupInboxMentionView,
  type MarketGroupResponse,
} from "@sigla/social";
import {
  createFakeDirectConversation,
  createTestSocialRuntime,
  testGroupHttpFailure,
} from "@sigla/social/testing";
import {
  createTestUserRuntime,
  testUserProfile,
  TestUserRuntimeProvider,
} from "@sigla/users/testing";

import { MarketChatTab } from "./MarketChatTab";

// 真 `useMarketGroup` / `useDmInbox` / `useMyBlockedIds` 跑在 fake Social runtime 上（ADR-0323 §5）：
// 市场群走群聊 HTTP 传输，收件箱 / 屏蔽名单走假私信客户端；成员态由真 `marketGroupMembershipOf`
// 从收件箱 reset 帧里的群条目（`mocks.inboxGroups`）合成。
const mocks = vi.hoisted(() => ({
  inboxGroups: [] as unknown[],
  navigate: vi.fn(),
  openLogin: vi.fn(),
  toastError: vi.fn(),
  join: vi.fn(),
  blockedIds: new Set<string>() as ReadonlySet<string>,
}));

vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ locale: "en" }),
  useNavigate: () => mocks.navigate,
  Link: ({
    children,
    params,
    to: _to,
    ...rest
  }: {
    readonly children: ReactNode;
    readonly params: { readonly groupId: string };
    readonly to: string;
  }) => (
    <a data-group-id={params.groupId} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/platform/social/useDmPeer", () => ({ useDmPeer: () => ({ name: "alice" }) }));
vi.mock("@/platform/auth/loginDialogStore", () => ({ useOpenLoginDialog: () => mocks.openLogin }));
vi.mock("@sigla/uikit/ui/sonner", () => ({ toast: { error: mocks.toastError } }));
vi.mock("@/layout/sidebar/SidebarGroupAvatar", () => ({ SidebarGroupAvatar: () => null }));

beforeAll(() => {
  i18n.load("en", {});
  i18n.activate("en");
});

function group(overrides: Partial<MarketGroupResponse> = {}): MarketGroupResponse {
  return {
    state: "active",
    groupId: "grp_1",
    name: "BTC",
    origin: "asset",
    official: true,
    memberCount: 2,
    onlineCount: 3,
    messages: [],
    headSeq: 7,
    ...overrides,
  };
}

const MENTION: GroupInboxMentionView = {
  channelId: "ch_1",
  seq: 3,
  messageId: "m3",
  senderId: "kai",
  kind: "mention",
  preview: "gm",
  at: "2026-11-13T00:00:00.000Z",
};

/** 收件箱里本人已加入的群条目（线上形状）；`mentions` 条数即 @ 数。 */
function inboxGroup(overrides: Partial<GroupInboxEntryView> = {}): GroupInboxEntryView {
  return {
    groupId: "grp_1",
    name: "BTC",
    role: "member",
    visibility: "public",
    joinedAt: "2026-11-01T00:00:00.000Z",
    archivedAt: null,
    notify: "mentions",
    pinnedAt: null,
    reads: [],
    lastReadAt: null,
    mutedUntil: null,
    mentions: [],
    lastMentionAt: null,
    version: 1,
    rev: 1,
    ...overrides,
  };
}

async function view(entryGroup: MarketGroupResponse | null) {
  const fake = createFakeDirectConversation({ a: "u1", b: "u2" });
  const dm = fake.clientFor("u1");
  const social = createTestSocialRuntime({
    dm: {
      ...dm,
      http: { ...dm.http, blockedIds: () => Promise.resolve([...mocks.blockedIds]) },
      // 收件箱 WS 一连上就回一帧 reset，群条目取自 `mocks.inboxGroups`。
      inbox: {
        open: (_since, sink) => {
          sink.onConnected(true);
          sink.onFrame({
            type: "sigla_inbox_sync",
            mode: "reset",
            rev: 1,
            entries: [],
            groups: (mocks.inboxGroups as GroupInboxEntryView[]).map((entry) => ({
              groupId: entry.groupId,
              entry,
              rev: entry.rev,
            })),
          });
          return { close: () => undefined, request: () => new Promise<never>(() => undefined) };
        },
      },
    },
    groups: {
      http: {
        marketGroup: () =>
          entryGroup === null ? new Promise<never>(() => undefined) : Promise.resolve(entryGroup),
        joinMarketGroup: mocks.join,
      },
    },
  });
  const rendered = render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
          bindRuntime(socialRuntimeSlot, social),
        ]}
      >
        <TestUserRuntimeProvider runtime={users}>
          <I18nProvider i18n={i18n}>
            <MarketChatTab market="perp:BTC" active />
          </I18nProvider>
        </TestUserRuntimeProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>,
  );
  // 群预览落定（loading → ready）。
  if (entryGroup !== null)
    await waitFor(() =>
      expect(
        document.querySelector(
          '[data-testid="market-chat"],[data-testid="market-chat-virtual"],[data-testid="market-chat-none"]',
        ),
      ).not.toBeNull(),
    );
  return rendered;
}

// 真 `useDmSession` 跑在假资料会话上（本人 u1）。
const users = createTestUserRuntime({ profile: testUserProfile({ userId: "u1" }) });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.inboxGroups = [];
  mocks.join.mockResolvedValue({ groupId: "grp_1" });
  mocks.blockedIds = new Set();
});

describe("MarketChatTab", () => {
  it("虚群只画一行邀请；点加入落地后进群页", async () => {
    await view(group({ state: "virtual", groupId: null, memberCount: 0, onlineCount: 0 }));
    expect(screen.getByTestId("market-chat-virtual").textContent).toContain(
      "BTC group · No one yet",
    );
    expect(screen.queryByTestId("market-chat-message")).toBeNull();

    fireEvent.click(screen.getByTestId("market-chat-join"));
    await waitFor(() =>
      expect(mocks.navigate).toHaveBeenCalledWith({
        to: "/$locale/groups/$groupId",
        params: { locale: "en", groupId: "grp_1" },
      }),
    );
    expect(mocks.join).toHaveBeenCalledTimes(1);
  });

  it("被封禁者点加入：提示被拒，不导航", async () => {
    mocks.join.mockRejectedValue(testGroupHttpFailure(403, "BANNED"));
    await view(group());
    fireEvent.click(screen.getByTestId("market-chat-join"));
    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith("You’re banned from this group."),
    );
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it("已加入：主按钮是打开，并显示 @ 数", async () => {
    mocks.inboxGroups = [inboxGroup({ mentions: [MENTION, { ...MENTION, seq: 4 }] })];
    await view(group());
    expect(screen.getByTestId("market-chat-mentions").textContent).toBe("@2");
    expect(screen.queryByTestId("market-chat-join")).toBeNull();
    fireEvent.click(screen.getByTestId("market-chat-open"));
    expect(mocks.navigate).toHaveBeenCalledWith({
      to: "/$locale/groups/$groupId",
      params: { locale: "en", groupId: "grp_1" },
    });
  });

  it("归档：只读说明 + Open，不出加入按钮，不显示在线数", async () => {
    await view(group({ state: "archived" }));
    expect(screen.getByTestId("market-chat").textContent).toContain(
      "This group is archived and read-only.",
    );
    expect(screen.queryByTestId("market-chat-join")).toBeNull();
    expect(screen.getByTestId("market-chat-open")).toBeTruthy();
    expect(screen.queryByTestId("market-chat-online")).toBeNull();
  });

  it("我屏蔽的人折叠为 Blocked user，点 Show message 展开；纯图片给 Photo 占位", async () => {
    mocks.blockedIds = new Set(["spammer"]);
    await view(
      group({
        messages: [
          {
            seq: 1,
            senderId: "kai",
            role: "moderator",
            body: "gm",
            hasImage: false,
            at: "2026-11-13T00:00:00.000Z",
          },
          {
            seq: 2,
            senderId: "mia",
            role: null,
            body: null,
            hasImage: true,
            at: "2026-11-13T00:00:00.000Z",
          },
          {
            seq: 3,
            senderId: "spammer",
            role: null,
            body: "buy my coin",
            hasImage: false,
            at: "2026-11-13T00:00:00.000Z",
          },
        ],
      }),
    );
    expect(screen.getAllByTestId("market-chat-message")).toHaveLength(2);
    expect(screen.getByTestId("market-chat").textContent).toContain("Photo");
    expect(screen.getByTestId("market-chat").textContent).not.toContain("buy my coin");
    fireEvent.click(screen.getByText("Show message"));
    expect(screen.getByTestId("market-chat").textContent).toContain("buy my coin");
  });

  it("群头整行是进群页的链接（访客只读）", async () => {
    await view(group());
    expect(screen.getByTestId("market-chat-header").getAttribute("data-group-id")).toBe("grp_1");
  });

  it("没有群的市场不画入口", async () => {
    await view(group({ state: "none", groupId: null, name: null }));
    expect(screen.getByTestId("market-chat-none")).toBeTruthy();
  });
});
