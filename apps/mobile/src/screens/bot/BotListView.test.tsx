// Bot 列表（SIGLA-1680，稿 `mobile-bot` / `mobile-bot-sheet-context` / `mobile-bot-sheet-delete`）：
// 行 = 头像 + 名字（静音带图标）+ 预览位（模型 key 失效时换红字原因）；左滑 Mute / Delete，长按 Mute / Edit / Delete；
// 删除先过确认才调服务端；空态 = EmptyState「No bots yet」+「New bot」。
import { act, createElement, type ReactElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { KeyFailure } from "@sigla/agent-tooling";
import { botRuntimeSlot, type BotView } from "@sigla/bot";
import {
  createTestBotOwnerSession,
  createTestBotRuntime,
  testBotResponse,
} from "@sigla/bot/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { socialRuntimeSlot } from "@sigla/social";
import { createTestSocialRuntime } from "@sigla/social/testing";
import { strategyRuntimeSlot } from "@sigla/strategy";
import { createTestStrategyRuntime } from "@sigla/strategy/testing";

import { BotListView } from "./BotTabViews";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const SESSION = createTestBotOwnerSession({ userId: "u1" });
const DEMAND = { display: true, data: true } as never;

/** 线上形状的 bot（时间戳是 ISO 串）。 */
function bot(overrides: Partial<BotView> = {}) {
  return {
    botId: "b1",
    name: "Morning Brief",
    instructions: "",
    templateKey: null,
    lastMessageAt: null,
    lastMessagePreview: null,
    unread: false,
    avatar: { shape: "bell", color: "amber" },
    notificationsMuted: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

const mocks = vi.hoisted(() => ({
  bots: { data: [] as unknown[] },
  openBot: vi.fn(),
  openDm: vi.fn(),
  /** 收件箱 WS 的 reset 帧里的私信行。 */
  inboxEntries: [] as unknown[],
  /** 静音 / 删除端点是否回失败。 */
  patchFails: false,
  removeFails: false,
  fixCredential: vi.fn(),
  confirm: vi.fn(),
  /** 删 bot 前拉它建的策略（真 `useBotDeployments` 经 fake runtime 的端点，SIGLA-2190）。 */
  listStrategies: vi.fn(),
  stopDeployment: vi.fn(),
  editBot: vi.fn(),
  notify: vi.fn(),
  hapticSuccess: vi.fn(),
  hapticError: vi.fn(),
}));

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
  useWindowDimensions: () => ({ width: 402, height: 874 }),
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("@lingui/react", () => {
  const translate = (
    message: { message?: string; id?: string; values?: Record<string, string> } | string,
  ) =>
    typeof message === "string"
      ? message
      : (message.message ?? message.id ?? "").replace(
          /\{(\w+)\}/g,
          (_match, key: string) => message.values?.[key] ?? `{${key}}`,
        );
  return { useLingui: () => ({ _: translate, i18n: { _: translate } }) };
});
vi.mock("../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ text3: "#888" }),
}));
vi.mock("../../platform/feedback/feedback", () => ({ notify: mocks.notify }));
vi.mock("../../platform/haptics/haptics", () => ({
  hapticSuccess: mocks.hapticSuccess,
  hapticError: mocks.hapticError,
}));
// 私信行自带公开资料读取（网络）；这里只断言列表混排与跳转，行本体归 DmListRow 自己的测试
vi.mock("../messages/DmListRow", () => ({ DmListRow: "DmListRow" }));
vi.mock("../messages/GroupListRow", () => ({ GroupListRow: "GroupListRow" }));
vi.mock("../Placeholder", () => ({ Placeholder: "Placeholder" }));
// 暂停横幅自带所有者状态读写（SIGLA-2072），其行为在 owner/BotOwnerPause.test；这里只断言挂载位置
vi.mock("./BotPausedBanner", () => ({ BotPausedBanner: "BotPausedBanner" }));
// kit 件只断言挂了谁 + 关键 props（手势与原生菜单的真实交互归 verify-mobile）
vi.mock("./BotAvatar", () => ({ BotAvatar: "BotAvatar" }));
vi.mock("../../ui", () => {
  const passthrough = (name: string) =>
    function Passthrough({ children, ...props }: { children?: ReactNode }) {
      return createElement(name, props, children);
    };
  return {
    Icon: "Ionicons",
    Button: "Button",
    Card: "Card",
    ContentScrollAnchor: passthrough("ContentScrollAnchor"),
    EmptyState: "EmptyState",
    FormScrollView: "FormScrollView",
    IconHero: "IconHero",
    LoadingPanel: "LoadingPanel",
    StatePanel: "StatePanel",
    SwipeActions: passthrough("SwipeActions"),
    ContextMenu: passthrough("ContextMenu"),
    FlashList: ({
      data,
      renderItem,
      ListHeaderComponent,
    }: {
      data: readonly { kind: string; bot?: BotView; entry?: { conversationId: string } }[];
      renderItem: (info: { item: never }) => ReactNode;
      ListHeaderComponent?: ReactNode;
    }) =>
      createElement(
        "FlashList",
        null,
        ListHeaderComponent,
        data.map((item) =>
          createElement(
            "Item",
            { key: item.kind === "bot" ? item.bot?.botId : item.entry?.conversationId },
            renderItem({ item: item as never }),
          ),
        ),
      ),
    PillTabs: "PillTabs",
    SkeletonList: "SkeletonList",
    useConfirmDestructive: () => mocks.confirm,
  };
});

const CHAT_FAILURE: KeyFailure = {
  credentialId: "c1",
  provider: "anthropic",
  endpointName: null,
  region: null,
  reason: "invalid_key",
  since: "2026-11-06T10:42:00.000Z",
  chat: true,
  check: false,
  pausedRoutines: 0,
  pausedBotIds: [],
};
const WATCH_FAILURE: KeyFailure = {
  ...CHAT_FAILURE,
  provider: "deepseek",
  chat: false,
  check: true,
  pausedRoutines: 1,
  pausedBotIds: ["b2"],
};

// 真 hook 跑在假 apps/bot / 假私信收件箱上（ADR-0323 §5）：bot 列表走路由表，静音 / 删除 / 预取的请求入参在 `fake.calls` 断言；
// 收件箱 WS 一连上就回一帧 reset，私信行取自 `mocks.inboxEntries`。
const fake = createTestBotRuntime({
  routes: {
    "GET /bots": () => ({ bots: mocks.bots.data }),
    "PATCH /bots/:botId": (request) =>
      mocks.patchFails
        ? testBotResponse(500, { error: "BOOM" })
        : { bot: bot({ botId: request.params["botId"] ?? "" }) },
    "DELETE /bots/:botId": () =>
      mocks.removeFails ? testBotResponse(500, { error: "BOOM" }) : { disabledSkills: [] },
    "POST /ws-ticket": () => ({ ticket: "ticket-1" }),
  },
});
// 每次渲染一份新的：收件箱连接器按用户缓存、引用计数，前面的渲染没卸载会占着连接
const newSocial = () =>
  createTestSocialRuntime({
    dm: {
      inbox: {
        open: (_since, sink) => {
          sink.onConnected(true);
          sink.onFrame({
            type: "sigla_inbox_sync",
            mode: "reset",
            rev: 1,
            entries: mocks.inboxEntries as never,
          });
          return { close: () => undefined, request: () => new Promise<never>(() => undefined) };
        },
      },
    },
  });
let restoreFetch: () => void = () => undefined;

/** 删 bot 时的策略走真 hook：fake runtime 的列表 / 停止端点接到 `mocks`。 */
function withStrategy(element: ReactElement): ReactElement {
  const runtime = createTestStrategyRuntime({
    api: { listStrategies: mocks.listStrategies, stopDeployment: mocks.stopDeployment },
  });
  return (
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
          bindRuntime(botRuntimeSlot, fake.runtime),
          bindRuntime(socialRuntimeSlot, newSocial()),
          bindRuntime(strategyRuntimeSlot, runtime),
        ]}
      >
        {element}
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}

/** 等 fake 端点与 React Query 落定。 */
async function flush(): Promise<void> {
  for (let tick = 0; tick < 3; tick += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function render(keyFailures: readonly KeyFailure[] | null = [], onCreateBot = vi.fn()) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() =>
    renderer.render(
      withStrategy(
        <BotListView
          onFirstDraw={() => undefined}
          keyFailures={keyFailures}
          session={SESSION}
          demand={DEMAND}
          onOpenBot={mocks.openBot}
          onOpenDm={mocks.openDm}
          onOpenGroup={vi.fn()}
          onFixCredential={mocks.fixCredential}
          onCreateBot={onCreateBot}
          onEditBot={mocks.editBot}
          onPin={vi.fn()}
          onPinGroup={vi.fn()}
          onMute={vi.fn()}
          onDelete={vi.fn()}
        />,
      ),
    ),
  );
  await flush();
  return renderer.container;
}

function one(container: TestInstance, predicate: (node: TestInstance) => boolean): TestInstance {
  const matches = container.queryAll(predicate);
  expect(matches).toHaveLength(1);
  return matches[0]!;
}

function byTestID(container: TestInstance, testID: string) {
  return container.queryAll((node) => node.props["testID"] === testID);
}

function texts(container: TestInstance): string[] {
  return container
    .queryAll((node) => node.type === "Text")
    .map((node) => node.children.filter((child) => typeof child === "string").join(""));
}

interface Swipe {
  readonly key: string;
  readonly label: string;
  readonly onPress: () => void;
}

function swipeActions(container: TestInstance): Swipe[] {
  return one(container, (node) => node.type === "SwipeActions").props["actions"] as Swipe[];
}

function contextMenu(container: TestInstance) {
  const menu = one(container, (node) => node.type === "ContextMenu");
  return menu.props as {
    actions: { key: string; label: string; tone?: string }[];
    onAction: (key: string) => void;
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  fake.calls.length = 0;
  restoreFetch = fake.installFetch();
  mocks.patchFails = false;
  mocks.removeFails = false;
  mocks.listStrategies.mockResolvedValue({ scripts: [], summary: {} });
  mocks.stopDeployment.mockResolvedValue({ status: "stopped" });
  mocks.bots = { data: [bot()] };
  mocks.inboxEntries = [];
});
afterEach(() => restoreFetch());

describe("BotListView · 行", () => {
  it("静音的 bot 名字旁挂静音图标，未静音不挂", async () => {
    mocks.bots.data = [bot({ botId: "b1" }), bot({ botId: "b2", notificationsMuted: true })];
    const container = await render();
    expect(byTestID(container, "bot-row-b1-muted")).toHaveLength(0);
    expect(byTestID(container, "bot-row-b2-muted")).toHaveLength(1);
  });

  it("行上画最后一条消息预览 / 时间 / 未读点（稿 mobile-bot）", async () => {
    mocks.bots.data = [
      bot({
        botId: "b1",
        lastMessageAt: new Date().toISOString(),
        lastMessagePreview: "Overnight markets: BTC 80,886.5",
        unread: true,
      }),
      bot({ botId: "b2", lastMessageAt: null, lastMessagePreview: null, unread: false }),
    ];
    const container = await render();
    expect(texts(container)).toContain("Overnight markets: BTC 80,886.5");
    expect(byTestID(container, "bot-row-b1-time")).toHaveLength(1);
    expect(byTestID(container, "bot-row-b1-unread")).toHaveLength(1);
    expect(byTestID(container, "bot-row-b2-time")).toHaveLength(0);
    expect(byTestID(container, "bot-row-b2-unread")).toHaveLength(0);
  });

  it("模型 key 失效 ⇒ 预览位换成红字原因；正常时没有原因", async () => {
    expect(texts(await render()).some((text) => text.startsWith("Paused:"))).toBe(false);
    const paused = await render([CHAT_FAILURE]);
    const [reason] = byTestID(paused, "bot-row-b1-paused");
    expect(reason?.props["className"]).toContain("text-short");
    expect(texts(paused)).toContain(
      "Paused: your Anthropic key stopped working. Replace it or switch models.",
    );
  });

  it("只有巡检槽失效 ⇒ 只点名有 Routine 被暂停的 bot", async () => {
    mocks.bots.data = [bot({ botId: "b1" }), bot({ botId: "b2" })];
    const paused = await render([WATCH_FAILURE]);
    expect(byTestID(paused, "bot-row-b1-paused")).toHaveLength(0);
    expect(byTestID(paused, "bot-row-b2-paused")).not.toHaveLength(0);
    expect(texts(paused)).toContain(
      "Paused: your DeepSeek key stopped working. Replace it or switch models.",
    );
  });
});

describe("BotListView · 点行", () => {
  it("正常 ⇒ 进这个 bot 的对话", async () => {
    const menu = one(await render(), (node) => node.type === "ContextMenu");
    act(() => (menu.props["onPress"] as () => void)());
    expect(mocks.openBot).toHaveBeenCalledWith("b1");
    expect(mocks.fixCredential).not.toHaveBeenCalled();
  });

  it("按下即预取这个 bot 的线程（换票 + 读副本，ADR-0229 §1）", async () => {
    const menu = one(await render(), (node) => node.type === "ContextMenu");
    act(() => (menu.props["onPressIn"] as () => void)());
    await vi.waitFor(() =>
      expect(fake.calls.filter((call) => call.path === "/ws-ticket")).toHaveLength(1),
    );
    expect(fake.calls.find((call) => call.path === "/ws-ticket")?.body).toEqual({ bot: "b1" });
    expect(mocks.openBot).not.toHaveBeenCalled();
  });

  it("只有巡检槽失效 ⇒ 对话照常，点行仍进线程", async () => {
    const menu = one(await render([WATCH_FAILURE]), (node) => node.type === "ContextMenu");
    act(() => (menu.props["onPress"] as () => void)());
    expect(mocks.openBot).toHaveBeenCalledWith("b1");
    expect(mocks.fixCredential).not.toHaveBeenCalled();
  });

  it("对话槽失效 ⇒ 点行去修（列表不再有横幅）", async () => {
    const menu = one(await render([CHAT_FAILURE]), (node) => node.type === "ContextMenu");
    act(() => (menu.props["onPress"] as () => void)());
    expect(mocks.fixCredential).toHaveBeenCalledOnce();
    expect(mocks.openBot).not.toHaveBeenCalled();
    // 不进对话就不预取
    expect(menu.props["onPressIn"]).toBeUndefined();
  });
});

describe("BotListView · 静音", () => {
  const patches = () => fake.calls.filter((call) => call.method === "PATCH");

  it("左滑 Mute ⇒ 调服务端静音；已静音的 bot 是 Unmute", async () => {
    mocks.bots.data = [bot({ botId: "b1" })];
    const [mute] = swipeActions(await render());
    expect(mute?.label).toBe("Mute");
    await act(async () => mute?.onPress());
    await vi.waitFor(() => expect(patches()).toHaveLength(1));
    expect(patches()[0]).toMatchObject({ path: "/bots/b1", body: { notificationsMuted: true } });

    mocks.bots.data = [bot({ botId: "b1", notificationsMuted: true })];
    const [unmute] = swipeActions(await render());
    expect(unmute?.label).toBe("Unmute");
    await act(async () => unmute?.onPress());
    await vi.waitFor(() => expect(patches()).toHaveLength(2));
    expect(patches()[1]).toMatchObject({ path: "/bots/b1", body: { notificationsMuted: false } });
  });

  it("长按菜单 Mute notifications 同一条路", async () => {
    const menu = contextMenu(await render());
    expect(menu.actions.map((action) => action.key)).toEqual(["mute", "edit", "delete"]);
    expect(menu.actions[0]?.label).toBe("Mute notifications");
    await act(async () => menu.onAction("mute"));
    await vi.waitFor(() => expect(patches()).toHaveLength(1));
    expect(patches()[0]).toMatchObject({ path: "/bots/b1", body: { notificationsMuted: true } });
  });

  it("失败提示一次", async () => {
    mocks.patchFails = true;
    const [mute] = swipeActions(await render());
    await act(async () => mute?.onPress());
    await vi.waitFor(() => expect(mocks.notify).toHaveBeenCalledWith(expect.any(String), "error"));
    expect(mocks.notify).toHaveBeenCalledOnce();
  });
});

describe("BotListView · 删除", () => {
  const removals = () => fake.calls.filter((call) => call.method === "DELETE");

  it("左滑 Delete ⇒ 先弹确认，确认前不调服务端；确认后删除并轻触感", async () => {
    const remove = swipeActions(await render())[1];
    expect(remove?.key).toBe("delete");
    await act(async () => remove?.onPress());
    await flush();
    expect(mocks.listStrategies).toHaveBeenCalledWith({ botId: "b1" });
    expect(removals()).toHaveLength(0);
    expect(mocks.confirm).toHaveBeenCalledWith({
      message:
        "Delete “Morning Brief”? Its conversation and routines are deleted too. This can’t be undone.\n\nFiles on your computer aren’t affected. To clear them, reset your computer in Bot settings.",
      confirmLabel: "Delete bot",
      onConfirm: expect.any(Function),
    });
    const { onConfirm } = mocks.confirm.mock.calls[0]?.[0] as { onConfirm: () => void };
    await act(async () => onConfirm());
    await vi.waitFor(() => expect(mocks.hapticSuccess).toHaveBeenCalledOnce());
    expect(removals().map((call) => call.path)).toEqual(["/bots/b1"]);
    mocks.removeFails = true;
    await act(async () => onConfirm());
    await vi.waitFor(() => expect(mocks.hapticError).toHaveBeenCalledOnce());
    expect(mocks.notify).toHaveBeenCalledWith(expect.any(String), "error", {
      whileSheetOpen: "show",
    });
  });

  it("长按菜单 Delete bot 是红字，同样先确认", async () => {
    const menu = contextMenu(await render());
    expect(menu.actions[2]).toMatchObject({ label: "Delete bot", tone: "short" });
    await act(async () => menu.onAction("delete"));
    await flush();
    expect(mocks.confirm).toHaveBeenCalledOnce();
    expect(removals()).toHaveLength(0);
  });

  const run = (id: string, mode: "live" | "paper", status: "running" | "paused", pct: string) => ({
    deployment: { id, mode, status },
    returnPct: pct,
  });
  /** 这个 bot 建的策略：一条策略两个在跑的部署（实盘运行中 + 模拟暂停中）。 */
  const RUNNING = {
    scripts: [
      {
        script: { id: "s1", name: "BTC trend rider" },
        activeRuns: [run("d1", "live", "running", "2.31"), run("d2", "paper", "paused", "-1.12")],
      },
    ],
    summary: {},
  };

  it("它建的策略还在跑（SIGLA-2190）：说明写明会继续运行，多一个「一起停止」；选它先停完（实盘平仓）再删", async () => {
    mocks.listStrategies.mockResolvedValue(RUNNING);
    const remove = swipeActions(await render())[1];
    await act(async () => remove?.onPress());
    await flush();

    const request = mocks.confirm.mock.calls[0]?.[0] as {
      message: string;
      confirmLabel: string;
      alternative: { label: string; onPress: () => void };
    };
    expect(request.message).toContain(
      "Strategies it created keep running (2 deployed, 1 live). Stopping closes live positions at market.",
    );
    expect(request.confirmLabel).toBe("Delete bot, keep strategies");
    expect(request.alternative.label).toBe("Delete bot and stop strategies");

    act(() => request.alternative.onPress());
    expect(removals()).toHaveLength(0);
    await flush();
    expect(mocks.stopDeployment.mock.calls).toEqual([
      ["d1", "close"],
      ["d2", undefined],
    ]);
    await vi.waitFor(() => expect(removals().map((call) => call.path)).toEqual(["/bots/b1"]));
  });

  it("一起停止时有一个停不了：不删 bot，提示一次", async () => {
    mocks.listStrategies.mockResolvedValue(RUNNING);
    mocks.stopDeployment.mockRejectedValueOnce(new Error("CLOSE_FAILED"));
    const remove = swipeActions(await render())[1];
    await act(async () => remove?.onPress());
    await flush();
    const request = mocks.confirm.mock.calls[0]?.[0] as {
      alternative: { onPress: () => void };
    };
    act(() => request.alternative.onPress());
    await flush();

    expect(removals()).toHaveLength(0);
    expect(mocks.hapticError).toHaveBeenCalledOnce();
    expect(mocks.notify).toHaveBeenCalledWith(expect.any(String), "error", {
      whileSheetOpen: "show",
    });
  });

  it("拉不到它建的策略的部署：按没有处理，照原样只给删除", async () => {
    mocks.listStrategies.mockRejectedValue(new Error("offline"));
    const remove = swipeActions(await render())[1];
    await act(async () => remove?.onPress());
    await flush();
    expect(mocks.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ confirmLabel: "Delete bot" }),
    );
    expect(mocks.confirm.mock.calls[0]?.[0]).not.toHaveProperty("alternative");
  });
});

function dmEntry(conversationId: string, peerId: string, folder: "primary" | "requests" | "spam") {
  return {
    kind: "dm",
    conversationId,
    peerId,
    version: 1,
    lastSeq: 1,
    lastMessageId: "m1",
    lastSenderId: peerId,
    preview: "hi",
    lastMessageAt: "2026-01-01T00:00:00.000Z",
    lastMessageUnsent: false,
    readSeq: 0,
    unreadCount: 1,
    folder,
    requestSignal: null,
    pinnedAt: null,
    mutedUntil: null,
    hiddenAt: null,
    rev: 1,
  };
}

function inboxWith(primary: unknown[], requests: unknown[], spam: unknown[] = []) {
  return [...primary, ...requests, ...spam];
}

describe("BotListView · Chats 混排（SIGLA-2135）", () => {
  it("Bot 行置顶、私信行排后面；点私信行进私信页", async () => {
    mocks.inboxEntries = inboxWith([dmEntry("dm_1", "u2", "primary")], []);
    const container = await render();
    const items = container.queryAll((node) => node.type === "Item");
    expect(items).toHaveLength(2);
    expect(items[0]!.queryAll((node) => node.type === "ContextMenu")).toHaveLength(1);
    const dmRow = one(container, (node) => node.type === "DmListRow");
    act(() => (dmRow.props["onPress"] as () => void)());
    expect(mocks.openDm).toHaveBeenCalledWith("u2");
  });

  it("没有 bot 但有私信：不显示空态，列表只有私信行", async () => {
    mocks.bots.data = [];
    mocks.inboxEntries = inboxWith([dmEntry("dm_1", "u2", "primary")], []);
    const container = await render();
    expect(byTestID(container, "bot-empty")).toHaveLength(0);
    expect(one(container, (node) => node.type === "DmListRow")).toBeDefined();
  });
});

describe("BotListView · 编辑 / 空态", () => {
  it("长按菜单 Edit bot ⇒ 交给列表所在屏开编辑表单（带这个 bot）", async () => {
    const menu = contextMenu(await render());
    act(() => menu.onAction("edit"));
    expect(mocks.editBot).toHaveBeenCalledOnce();
    expect((mocks.editBot.mock.calls[0]?.[0] as BotView).botId).toBe("b1");
  });

  it("没有 bot ⇒ EmptyState「No bots yet」+「New bot」", async () => {
    mocks.bots.data = [];
    const onCreateBot = vi.fn();
    const container = await render([], onCreateBot);
    const empty = one(container, (node) => node.type === "EmptyState");
    // 暂停横幅与有无 bot 无关，空态也在
    one(container, (node) => node.type === "BotPausedBanner");
    // 列表顶那行「New message」已删（SIGLA-2356 单一入口）：私信 / 建群只从顶栏「+」菜单进
    expect(byTestID(container, "chats-new-message")).toHaveLength(0);
    expect(empty.props["title"]).toBe("No bots yet");
    const action = empty.props["action"] as { label: string; onPress: () => void };
    expect(action.label).toBe("New bot");
    action.onPress();
    expect(onCreateBot).toHaveBeenCalledOnce();
  });
});

describe("BotListView · 会话筛选（SIGLA-2140）", () => {
  const filterLabels = (container: TestInstance) => {
    const tabs = one(container, (node) => node.type === "PillTabs");
    return (tabs.props["options"] as { value: string; label: string }[]).map((o) => o.label);
  };

  it("All / Bot / People / Requests 四档；Bot 只列 bot，People 只列主列表私信", async () => {
    mocks.inboxEntries = inboxWith(
      [dmEntry("dm_1", "u2", "primary")],
      [dmEntry("dm_2", "u3", "requests")],
    );
    const container = await render();
    expect(filterLabels(container)).toEqual(["All", "Bot", "People", "Groups", "Requests 1"]);
    const dmRows = () => container.queryAll((node) => node.type === "DmListRow");
    const botRows = () => container.queryAll((node) => node.type === "ContextMenu");
    expect(dmRows().map((row) => (row.props["entry"] as { peerId: string }).peerId)).toEqual([
      "u2",
    ]);
    const tabs = one(container, (node) => node.type === "PillTabs");
    act(() => (tabs.props["onChange"] as (value: string) => void)("bot"));
    expect(botRows()).toHaveLength(1);
    expect(dmRows()).toHaveLength(0);
    act(() => (tabs.props["onChange"] as (value: string) => void)("people"));
    expect(botRows()).toHaveLength(0);
    expect(dmRows()).toHaveLength(1);
  });

  it("Requests 分 Requests / Possible spam 两段，不画未读；没有会话时不出筛选", async () => {
    mocks.inboxEntries = inboxWith(
      [dmEntry("dm_1", "u2", "primary")],
      [dmEntry("dm_2", "u3", "requests")],
      [dmEntry("dm_3", "u4", "spam")],
    );
    const container = await render();
    const tabs = one(container, (node) => node.type === "PillTabs");
    act(() => (tabs.props["onChange"] as (value: string) => void)("requests"));
    expect(byTestID(container, "chats-section-requests")).toHaveLength(1);
    expect(byTestID(container, "chats-section-spam")).toHaveLength(1);
    const rows = container.queryAll((node) => node.type === "DmListRow");
    expect(rows.map((row) => (row.props["entry"] as { peerId: string }).peerId)).toEqual([
      "u3",
      "u4",
    ]);

    mocks.bots.data = [];
    mocks.inboxEntries = inboxWith([], []);
    expect(byTestID(await render(), "chats-folder")).toHaveLength(0);
  });
});
