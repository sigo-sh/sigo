// 真 `useDirectConversation` 跑在假私信（内存 DO，真 schema / 真判定）上（ADR-0323 §5）。
// 私信页（SIGLA-2135）：未登录 / 不能私信 / 空会话 / 有消息四态；发送走包内队列（乐观 pending，成功后清草稿）；
// 消息请求（SIGLA-2137）：收到的请求挂接受 / 删除条，发出的请求用掉那一条后输入栏换成说明。
import { act, createElement, Fragment, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type Root } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ChatMessageView } from "@sigla/chat-kernel";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { socialRuntimeSlot } from "@sigla/social";
import {
  createFakeDirectConversation,
  createTestSocialRuntime,
  testDmOpenFailure,
  type FakeDirectConversation,
  type TestSocialRuntimeOptions,
} from "@sigla/social/testing";
import {
  createTestUserRuntime,
  TEST_USER_API_ORIGIN,
  testUserProfile,
  TestUserRuntimeProvider,
} from "@sigla/users/testing";

import { DirectMessageScreen } from "./DirectMessageScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const PEER = "u2";
const LOOKS_LIKE_KEY = "ab".repeat(32);

const mocks = vi.hoisted(() => ({
  back: vi.fn(),
  push: vi.fn(),
  session: { userId: "u1", apiOrigin: "https://api.testnet.sigla.pro" } as {
    userId: string;
    apiOrigin: string;
  } | null,
  peerUser: undefined as
    { username: string; displayName: string | null; badge?: string } | undefined,
  following: true,
}));

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
vi.mock("expo-image", () => ({ Image: "Image" }));
vi.mock("@lingui/core", () => ({
  msg: (descriptor: { message: string }) => descriptor,
}));
vi.mock("@lingui/react", () => {
  const translate = (descriptor: string | { id?: string; message?: string }) =>
    typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id ?? "");
  return { useLingui: () => ({ _: translate, t: translate, i18n: { _: translate } }) };
});
vi.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ userId: PEER }),
  useRouter: () => ({ push: mocks.push, back: mocks.back }),
}));
vi.mock("react-native-keyboard-controller", () => ({
  KeyboardAvoidingView: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("../../platform/notifications/dmNotificationCenter", () => ({
  dismissDmNotifications: () => Promise.resolve(),
}));
vi.mock("../../platform/social/useDmPeer", () => ({
  useDmPeer: () => ({ user: mocks.peerUser, name: "Trader" }),
}));
vi.mock("../../platform/social/useDmRequestReputation", () => ({
  useDmRequestReputation: () => ({
    joinedAt: null,
    volume30d: undefined,
    accountValueTier: null,
    statsPrivate: false,
    loading: false,
  }),
}));
vi.mock("../../platform/chat/useScreenVisibility", () => ({
  useScreenVisibility: () => ({ isVisible: () => true, subscribe: () => () => undefined }),
}));
vi.mock("../../platform/haptics/haptics", () => ({ hapticImpact: vi.fn() }));
vi.mock("../../platform/feedback/feedback", () => ({ notify: vi.fn() }));
vi.mock("../../platform/navigation/ScreenDemandBoundary", () => ({
  ScreenDemandBoundary: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../platform/navigation/ScreenErrorBoundary", () => ({
  ScreenErrorBoundary: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../platform/navigation/screenDemandContext", () => ({
  useScreenDemand: () => ({ display: true, data: true }),
}));
vi.mock("../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ info: "#000", foreground: "#000", warning: "#aa0" }),
}));
vi.mock("./useMobileChatCashtagNavigation", () => ({
  useChatCashtagNavigation: () => ({ isOpenable: () => true, open: vi.fn() }),
}));
vi.mock("./pickDmImages", () => ({
  pickDmImages: vi.fn(() => Promise.resolve({ kind: "canceled" })),
}));
vi.mock("../../platform/chat/ThreadList", () => ({ ThreadList: "ThreadList" }));
vi.mock("../../platform/chat/ThreadSkeleton", () => ({ ThreadSkeleton: "ThreadSkeleton" }));
vi.mock("./DmRequestBanner", () => ({
  DmIncomingRequestBanner: "DmIncomingRequestBanner",
  DmOutgoingRequestNote: "DmOutgoingRequestNote",
}));
vi.mock("./DmConversationMenu", () => ({ DmConversationMenu: "DmConversationMenu" }));
vi.mock("./DmAttachments", () => ({ DmAttachments: "DmAttachments" }));
vi.mock("./DmCard", () => ({ DmCard: "DmCard" }));
vi.mock("./DmReportSheet", () => ({ DmReportSheet: "DmReportSheet" }));
vi.mock("../../ui", () => ({
  Header: ({ titleView, title }: { titleView?: ReactNode; title?: string }) =>
    (titleView as ReactNode) ?? createElement("Text", null, title),
  Screen: ({ children }: { children: ReactNode }) => children,
  StatePanel: "StatePanel",
  Icon: "Icon",
  Spinner: "Spinner",
  ChatComposer: (props: Record<string, unknown>) => createElement("ChatComposer", props),
  ComposerInput: (props: Record<string, unknown>) => createElement("ComposerInput", props),
  TriggerPicker: "TriggerPicker",
  ChatSurface: ({
    banner,
    footer,
    children,
  }: {
    banner?: ReactNode;
    footer?: ReactNode;
    children: (height: number) => ReactNode;
  }) => createElement(Fragment, null, banner, children(102), footer),
  ChatCardRegistryProvider: ({ children }: { children: ReactNode }) => children,
  DateDivider: "DateDivider",
  MessageActions: "MessageActions",
  MessageRow: "MessageRow",
  ReactionBar: "ReactionBar",
  ReplyPreview: "ReplyPreview",
  Sheet: "Sheet",
  SheetHeader: "SheetHeader",
  useHeaderOverlap: () => 98,
  useConfirmDestructive: () => vi.fn(),
  useSheetWith: () => ({ controller: { confirm: vi.fn() }, subject: null, present: vi.fn() }),
}));

function item(overrides: Partial<ChatMessageView> = {}): ChatMessageView {
  return {
    id: "m1",
    seq: 1,
    author: { kind: "human", id: "u2" },
    content: [
      {
        type: "text",
        text: [{ kind: "paragraph", inlines: [{ kind: "text", text: "hi" }] }],
      },
    ],
    replyTo: null,
    reactions: [],
    status: "sent",
    statusReason: null,
    edited: false,
    removed: null,
    underReview: null,
    createdAt: "2026-11-08T00:00:00.000Z",
    ...overrides,
  };
}

// 每个用例独占会话 ID：`conversation-store` 按（用户 × 会话）全局缓存，不同用例不能共用同一份。
let seq = 0;
let fake: FakeDirectConversation;
/** 本用例要换掉的私信传输端口（默认 = 假 DO 以 u1 身份的客户端）。 */
let dmOverride: TestSocialRuntimeOptions["dm"] | undefined;

function newFake(mode: "direct" | "request" = "direct", initiator: "u1" | "u2" = "u2") {
  seq += 1;
  fake = createFakeDirectConversation({
    a: initiator,
    b: initiator === "u1" ? "u2" : "u1",
    conversationId: `dm_t${seq}`,
    mode,
  });
}

let nextId = 0;
/** 对方 / 自己经假 DO 发一条（线上形状的真消息），并把 outbox 投递到收件箱。 */
async function say(from: "u1" | "u2", body: string) {
  nextId += 1;
  await fake.clientFor(from).conversations.send(fake.conversationId, {
    messageId: `01KS1G1A2134000000000${String(nextId).padStart(5, "0")}`,
    body,
  });
  fake.deliver();
}

/** 假 DO 客户端，但 `open` 被拒（收件箱等其余端口照常，不然 `useDmInbox` 拿不到连接）。 */
function openFailing(kind: Parameters<typeof testDmOpenFailure>[0]) {
  const dm = fake.clientFor("u1");
  return { ...dm, http: { ...dm.http, open: () => Promise.reject(testDmOpenFailure(kind)) } };
}

async function render(): Promise<Root> {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  // 真 `useUserFollowing` / `useUserBlock` 跑在假资料会话上（本人 u1，`mocks.following` 决定是否已关注 PEER）；
  // 关注状态读在一个宏任务后落地。
  // `mocks.session === null` = 未登录：不给资料即 idle 无会话（真 `useDmSession` 回 null）。
  const users = createTestUserRuntime({
    ...(mocks.session === null ? {} : { profile: testUserProfile({ userId: "u1" }) }),
    following: mocks.following ? [PEER] : [],
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const dm = dmOverride ?? fake.clientFor("u1");
  await act(async () =>
    renderer.render(
      <QueryClientProvider client={client}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(socialRuntimeSlot, createTestSocialRuntime({ dm })),
          ]}
        >
          <TestUserRuntimeProvider runtime={users}>
            <DirectMessageScreen />
          </TestUserRuntimeProvider>
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  return renderer;
}

const mounted = (renderer: Root, type: string) =>
  renderer.container.queryAll((element) => element.type === type);

/** 等 open + 会话 WS 落定（输入栏出现 = 会话 ready）。 */
async function settle(renderer: Root, type = "ChatComposer") {
  await vi.waitFor(() => expect(mounted(renderer, type).length).toBeGreaterThan(0));
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.session = { userId: "u1", apiOrigin: TEST_USER_API_ORIGIN };
  mocks.peerUser = undefined;
  mocks.following = true;
  dmOverride = undefined;
  newFake();
});

afterEach(() => {
  dmOverride = undefined;
});

describe("DirectMessageScreen", () => {
  it("未登录：只给登录提示，不建会话", async () => {
    mocks.session = null;
    const renderer = await render();
    expect(mounted(renderer, "StatePanel")[0]?.props["testID"]).toBe("dm-signed-out");
    await act(async () => renderer.unmount());
  });

  it("不能私信（open 被拒）：说明不可发，不露原因", async () => {
    dmOverride = openFailing("unavailable");
    const renderer = await render();
    await settle(renderer, "StatePanel");
    expect(mounted(renderer, "StatePanel")[0]?.props["testID"]).toBe("dm-unavailable");
    await act(async () => renderer.unmount());
  });

  it("门槛未满 / 额度用尽：两种说法分开给下一步（SIGLA-2138）", async () => {
    dmOverride = openFailing("quota");
    const quota = await render();
    await settle(quota, "StatePanel");
    expect(mounted(quota, "StatePanel")[0]?.props["testID"]).toBe("dm-request-blocked");
    expect(mounted(quota, "StatePanel")[0]?.props["message"]).toContain("today");
    await act(async () => quota.unmount());

    dmOverride = openFailing("gate");
    const gate = await render();
    await settle(gate, "StatePanel");
    expect(mounted(gate, "StatePanel")[0]?.props["message"]).toContain("24 hours");
    await act(async () => gate.unmount());
  });

  it("运营账号：私信头显示服务端下发的官方徽章", async () => {
    mocks.peerUser = { username: "ops", displayName: null, badge: "official" };
    const renderer = await render();
    expect(
      renderer.container.queryAll((element) => element.props?.["testID"] === "dm-official-badge"),
    ).toHaveLength(1);
    await act(async () => renderer.unmount());
  });

  it("空会话：给起手提示 + 输入栏，不挂列表", async () => {
    const renderer = await render();
    await vi.waitFor(() =>
      expect(mounted(renderer, "View").some((node) => node.props["testID"] === "dm-empty")).toBe(
        true,
      ),
    );
    expect(mounted(renderer, "ThreadList")).toHaveLength(0);
    expect(mounted(renderer, "ChatComposer")).toHaveLength(1);
    await act(async () => renderer.unmount());
  });

  it("有消息：挂共用线程列表（私信消息形状 + 未读规则），自己发的靠右", async () => {
    await say("u2", "hi");
    const renderer = await render();
    await settle(renderer, "ThreadList");
    const list = mounted(renderer, "ThreadList")[0]!;
    const thread = list.props["thread"] as { messages: ChatMessageView[] };
    expect(thread.messages).toHaveLength(1);
    expect(list.props["testIDPrefix"]).toBe("dm");
    const bubble = (list.props["renderMessage"] as (m: ChatMessageView) => unknown)(item());
    expect(bubble).toMatchObject({ type: "MessageRow", props: { mine: false } });
    await act(async () => renderer.unmount());
  });

  it("运营处置（SIGLA-2344）：对方待审给占位、删除换墓碑文案；我自己的待审气泡下多一行 Under review", async () => {
    await say("u2", "hi");
    const renderer = await render();
    await settle(renderer, "ThreadList");
    const render_ = mounted(renderer, "ThreadList")[0]!.props["renderMessage"] as (
      m: ChatMessageView,
    ) => { type: unknown; props: Record<string, unknown> };
    const held = render_(item({ underReview: "hidden", content: [] }));
    expect(held).toMatchObject({
      type: "MessageRow",
      props: { message: { underReview: "hidden" } },
    });
    const removed = render_(item({ removed: "moderator", content: [] }));
    expect(removed).toMatchObject({
      type: "MessageRow",
      props: { message: { removed: "moderator" }, labels: { removed: "Removed by a moderator" } },
    });
    const mine = render_(item({ author: { kind: "human", id: "u1" }, underReview: "own" }));
    expect(mine).toMatchObject({ type: "MessageRow", props: { mine: true } });
    await act(async () => renderer.unmount());
  });

  it("发送：入队成功后清空草稿", async () => {
    const renderer = await render();
    await settle(renderer);
    const composer = mounted(renderer, "ChatComposer")[0]!;
    act(() => (composer.props["onChangeText"] as (text: string) => void)("gm"));
    expect(mounted(renderer, "ChatComposer")[0]!.props["value"]).toBe("gm");
    act(() => (mounted(renderer, "ChatComposer")[0]!.props["onSend"] as () => void)());
    expect(mounted(renderer, "ChatComposer")[0]!.props["value"]).toBe("");
    await vi.waitFor(() => expect(fake.messages().map((message) => message.body)).toEqual(["gm"]));
    await act(async () => renderer.unmount());
  });

  it("收到的请求：挂接受 / 删除条且输入栏照常（回复即接受）；删除成功即返回列表", async () => {
    newFake("request", "u2");
    await say("u2", "hi");
    const renderer = await render();
    await settle(renderer, "DmIncomingRequestBanner");
    const banner = mounted(renderer, "DmIncomingRequestBanner")[0]!;
    expect(mounted(renderer, "ChatComposer")).toHaveLength(1);
    const list = mounted(renderer, "ThreadList")[0]!;
    const bubble = (list.props["renderMessage"] as (m: ChatMessageView) => unknown)(item());
    expect(bubble).toMatchObject({ type: "MessageRow", props: { mine: false } });
    const onRespond = banner.props["onRespond"] as (action: string) => Promise<boolean>;
    await act(async () => {
      await onRespond("delete");
    });
    expect(mocks.back).toHaveBeenCalledOnce();
    await act(async () => {
      await onRespond("accept");
    });
    expect(mocks.back).toHaveBeenCalledOnce();
    await act(async () => renderer.unmount());
  });

  it("发出的请求：气泡标「已作为请求发送」；那一条用掉后输入栏换成说明", async () => {
    newFake("request", "u1");
    await say("u1", "hi");
    const renderer = await render();
    await settle(renderer, "DmOutgoingRequestNote");
    expect(mounted(renderer, "ChatComposer")).toHaveLength(0);
    expect(mounted(renderer, "DmIncomingRequestBanner")).toHaveLength(0);
    const list = mounted(renderer, "ThreadList")[0]!;
    const mine = item({ author: { kind: "human", id: "u1" } });
    const bubble = (list.props["renderMessage"] as (m: ChatMessageView) => unknown)(mine) as {
      props: Record<string, unknown>;
    };
    expect(bubble).toMatchObject({ type: "MessageRow", props: { mine: true } });
    expect(bubble.props["meta"]).not.toBeNull();
    await act(async () => renderer.unmount());
  });

  it("密钥强证据：发送前拦下并解释，不入队（SIGLA-2146）", async () => {
    const renderer = await render();
    await settle(renderer);
    const composer = mounted(renderer, "ChatComposer")[0]!;
    // 真 `scanDmSecret`：BIP39 校验和通过的 12 词助记词 = 强证据
    act(() =>
      (composer.props["onChangeText"] as (text: string) => void)(`${"abandon ".repeat(11)}about`),
    );
    expect(
      mounted(renderer, "View").some((node) => node.props["testID"] === "dm-secret-block"),
    ).toBe(true);
    act(() => (mounted(renderer, "ChatComposer")[0]!.props["onSend"] as () => void)());
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(fake.messages()).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it("只是像密钥：只提示不拦，照常发送（SIGLA-2146）", async () => {
    const renderer = await render();
    await settle(renderer);
    const composer = mounted(renderer, "ChatComposer")[0]!;
    // 真 `scanDmSecret`：64 位 hex 但缺 0x 前缀 = 只是像私钥
    act(() => (composer.props["onChangeText"] as (text: string) => void)(LOOKS_LIKE_KEY));
    expect(
      mounted(renderer, "View").some((node) => node.props["testID"] === "dm-secret-hint"),
    ).toBe(true);
    act(() => (mounted(renderer, "ChatComposer")[0]!.props["onSend"] as () => void)());
    await vi.waitFor(() =>
      expect(fake.messages().map((message) => message.body)).toEqual([LOOKS_LIKE_KEY]),
    );
    await act(async () => renderer.unmount());
  });

  it("陌生人会话：顶部常驻安全条；已关注的人不显示（SIGLA-2146）", async () => {
    mocks.following = false;
    const stranger = await render();
    expect(mounted(stranger, "View").some((node) => node.props["testID"] === "dm-safety-bar")).toBe(
      true,
    );
    await act(async () => stranger.unmount());

    mocks.following = true;
    const friend = await render();
    expect(mounted(friend, "View").some((node) => node.props["testID"] === "dm-safety-bar")).toBe(
      false,
    );
    await act(async () => friend.unmount());
  });
});
