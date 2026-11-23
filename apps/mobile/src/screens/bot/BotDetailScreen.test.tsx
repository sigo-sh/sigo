// Bot profile（SIGLA-1682；设置重构 v2 SIGLA-2072，稿 `mobile-bot-detail`）：点头部开编辑 sheet；Alerts 开关 = 未静音，拨动即改单 bot 静音；
// Connections 小节（SIGLA-2390）：每个连接一行显示这个 bot 的级别，点行进级别页；另一行进「连接」页。
import { act, createElement, type ReactElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { botRuntimeSlot, type BotView } from "@sigla/bot";
import { createTestBotOwnerSession, createTestBotRuntime } from "@sigla/bot/testing";
import { connectorsRuntimeSlot } from "@sigla/connectors";
import { routinesRuntimeSlot } from "@sigla/routines";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { strategyRuntimeSlot, type StrategyList } from "@sigla/strategy";
import { createTestStrategyRuntime } from "@sigla/strategy/testing";
import { tradeExecutionRuntimeSlot } from "@sigla/trade-execution";
import { createTestTradeExecutionRuntime } from "@sigla/trade-execution/testing";

import { BotDetailScreen } from "./BotDetailScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const SESSION = createTestBotOwnerSession({ userId: "u1" });

const mocks = vi.hoisted(() => ({
  bot: undefined as unknown,
  connections: [] as unknown[],
  presentForm: vi.fn(),
  dismissAll: vi.fn(),
  push: vi.fn(),
  delegations: { data: undefined as unknown },
  confirmDelete: vi.fn(),
  notify: vi.fn(),
  /** 这个 bot 建的策略（SIGLA-2190）。 */
  strategies: { data: undefined as unknown },
}));

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0 }) }));
vi.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ bot: "b1" }),
  useRouter: () => ({ back: vi.fn(), push: mocks.push, dismissAll: mocks.dismissAll }),
}));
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
vi.mock("../../platform/feedback/feedback", () => ({ notify: mocks.notify }));
vi.mock("./useBotOwnerSession", () => ({ useBotOwnerSession: () => SESSION }));

vi.mock("./chat/editor/useConfirmDeleteBot", () => ({
  useConfirmDeleteBot: () => ({ confirmDelete: mocks.confirmDelete, isDeleting: false }),
}));
vi.mock("./chat/editor/BotFormSheetHost", () => ({ BotFormSheetHost: "BotFormSheetHost" }));
vi.mock("../strategies/StrategyListRow", () => ({ StrategyListRow: "StrategyListRow" }));
vi.mock("../strategies/StrategyInfo", () => ({
  InfoButton: "InfoButton",
  StrategyInfoSheet: "StrategyInfoSheet",
}));
vi.mock("./chat/editor/useBotFormSheet", () => ({
  useBotFormSheet: () => ({ controller: {}, subject: null, present: mocks.presentForm }),
}));
vi.mock("./BotAvatar", () => ({ BotAvatar: "BotAvatar" }));
vi.mock("../../ui", () => {
  const passthrough = (name: string) =>
    function Passthrough({ children, ...props }: { children?: ReactNode }) {
      return createElement(name, props, children);
    };
  return {
    Card: passthrough("Card"),
    Header: "Header",
    LoadingPanel: "LoadingPanel",
    Screen: passthrough("Screen"),
    SettingsRow: "SettingsRow",
    StatePanel: "StatePanel",
    Toggle: "Toggle",
    useSheetWith: () => ({ present: vi.fn(), controller: {}, subject: null }),
  };
});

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

/** 没摆数据的端点永不落定（= 一直在拉）。 */
const pending = () => new Promise<never>(() => undefined);

// 真 hook 跑在假 apps/bot 上（ADR-0323 §5）：bot 列表 / 委托 / 连接 / Routine 走路由表，静音的请求入参在 `fake.calls` 断言。
const fake = createTestBotRuntime({
  routes: {
    "GET /bots": () => ({ bots: [mocks.bot] }),
    "GET /bots/:botId/routines": () => ({ routines: [] }),
    "GET /delegations": () =>
      mocks.delegations.data === undefined ? pending() : mocks.delegations.data,
    "GET /connections": () => ({ connections: mocks.connections }),
    "PATCH /bots/:botId": () => ({ bot: mocks.bot }),
  },
});
let restoreFetch: () => void = () => undefined;

/** 策略列表走真 hook：fake runtime 的列表端点回 `mocks.strategies.data`（没摆 = 一直在拉）。 */
function withStrategy(element: ReactElement): ReactElement {
  const list = mocks.strategies.data as StrategyList | undefined;
  const runtime = createTestStrategyRuntime({
    api: list === undefined ? {} : { listStrategies: () => Promise.resolve(list) },
  });
  return (
    <QueryClientProvider client={new QueryClient()}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
          bindRuntime(botRuntimeSlot, fake.runtime),
          bindRuntime(routinesRuntimeSlot, fake.runtime),
          bindRuntime(tradeExecutionRuntimeSlot, createTestTradeExecutionRuntime()),
          bindRuntime(connectorsRuntimeSlot, fake.runtime),
          bindRuntime(strategyRuntimeSlot, runtime),
        ]}
      >
        {element}
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}

/** 渲染后等 bot 列表 / 连接 / 委托 / 策略列表（React Query + fake 端点）落定。 */
async function renderSettled(): Promise<TestInstance> {
  const renderer = createRoot({ textComponentTypes: ["Text", "Button"] });
  act(() => renderer.render(withStrategy(<BotDetailScreen />)));
  await act(async () => {
    await vi.waitFor(() => {
      const paths = fake.calls.map((call) => call.path);
      expect(paths).toEqual(expect.arrayContaining(["/bots", "/connections", "/delegations"]));
    });
    for (let tick = 0; tick < 5; tick += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  });
  return renderer.container;
}

/** 开关挂在行的 control 槽里（SettingsRow 是假件，不渲染槽位）。 */
function notificationsToggle(container: TestInstance) {
  return toggleOf(container, "bot-detail-notifications");
}

function toggleOf(container: TestInstance, rowTestID: string) {
  const row = one(container, rowTestID);
  return (row.props["control"] as { props: { on: boolean; onChange: (next: boolean) => void } })
    .props;
}

function one(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((node) => node.props["testID"] === testID);
  expect(matches).toHaveLength(1);
  return matches[0]!;
}

beforeEach(() => {
  vi.clearAllMocks();
  fake.calls.length = 0;
  restoreFetch = fake.installFetch();
  mocks.strategies = { data: undefined };
  mocks.bot = bot();
  mocks.connections = [
    {
      connectionId: "hl",
      connectorId: "hl",
      title: "Hyperliquid",
      alias: "hl",
      externalAccount: null,
      status: "active",
      builtin: true,
      writable: true,
      writeAuthorized: true,
      needsNoTrainingModel: false,
      files: null,
      grants: [{ botId: "b1", level: "write", writeMode: "ask" }],
    },
  ];
  mocks.delegations = { data: undefined };
});
afterEach(() => restoreFetch());

describe("BotDetailScreen · Alerts", () => {
  const mutes = () => fake.calls.filter((call) => call.method === "PATCH");

  it("未静音 ⇒ 开关开；拨关 ⇒ 静音这个 bot", async () => {
    const toggle = notificationsToggle(await renderSettled());
    expect(toggle.on).toBe(true);
    await act(async () => toggle.onChange(false));
    await vi.waitFor(() => expect(mutes()).toHaveLength(1));
    expect(mutes()[0]).toMatchObject({
      path: "/bots/b1",
      body: { notificationsMuted: true },
    });
  });

  it("已静音 ⇒ 开关关；拨开 ⇒ 取消静音", async () => {
    mocks.bot = bot({ notificationsMuted: true });
    const toggle = notificationsToggle(await renderSettled());
    expect(toggle.on).toBe(false);
    await act(async () => toggle.onChange(true));
    await vi.waitFor(() => expect(mutes()).toHaveLength(1));
    expect(mutes()[0]).toMatchObject({
      path: "/bots/b1",
      body: { notificationsMuted: false },
    });
  });
});

describe("BotDetailScreen · Edit", () => {
  it("点头部 ⇒ 本屏的编辑 sheet 呈现这个 bot；存好留在本屏", async () => {
    mocks.presentForm.mockResolvedValueOnce({
      status: "confirmed",
      value: { kind: "saved", botId: "b1" },
    });
    const edit = one(await renderSettled(), "bot-detail-header");
    await act(async () => (edit.props["onPress"] as () => void)());
    expect(mocks.presentForm).toHaveBeenCalledWith({
      session: SESSION,
      bot: expect.objectContaining({ botId: "b1" }),
    });
    expect(mocks.dismissAll).not.toHaveBeenCalled();
  });

  it("在表单里删掉 ⇒ 原生关闭完成后退回 Bot 列表；取消不退", async () => {
    mocks.presentForm.mockResolvedValueOnce({ status: "cancelled" });
    const container = await renderSettled();
    await act(async () => (one(container, "bot-detail-header").props["onPress"] as () => void)());
    expect(mocks.dismissAll).not.toHaveBeenCalled();
    mocks.presentForm.mockResolvedValueOnce({ status: "confirmed", value: { kind: "deleted" } });
    await act(async () => (one(container, "bot-detail-header").props["onPress"] as () => void)());
    expect(mocks.dismissAll).toHaveBeenCalledOnce();
  });
});

describe("BotDetailScreen · Connections", () => {
  it("HL 行显示这个 bot 的级别；点行 ⇒ 进级别页（带连接与 bot）", async () => {
    const row = one(await renderSettled(), "bot-detail-connection-hl");
    expect(row.props["value"]).toBe("Write");
    act(() => (row.props["onPress"] as () => void)());
    expect(mocks.push).toHaveBeenCalledWith({
      pathname: "/bot-connection-grant",
      params: { connection: "hl", bot: "b1" },
    });
  });

  it("没有这个 bot 的授予 ⇒ Off；Manage connectors ⇒ 进连接页", async () => {
    mocks.connections = [{ ...(mocks.connections[0] as object), grants: [] }];
    const container = await renderSettled();
    expect(one(container, "bot-detail-connection-hl").props["value"]).toBe("Off");
    act(() => (one(container, "bot-detail-manage-connections").props["onPress"] as () => void)());
    expect(mocks.push).toHaveBeenCalledWith("/bot-connections");
  });
});

describe("BotDetailScreen · 页底与说明", () => {
  it("Delete this bot ⇒ 确认后退回 Bot 列表", async () => {
    const row = one(await renderSettled(), "bot-detail-delete");
    act(() => (row.props["onPress"] as () => void)());
    expect(mocks.confirmDelete).toHaveBeenCalledWith(
      expect.objectContaining({ botId: "b1" }),
      expect.any(Function),
    );
    (mocks.confirmDelete.mock.calls[0]![1] as () => void)();
    expect(mocks.dismissAll).toHaveBeenCalledOnce();
  });

  it("全局交易授权关着 ⇒ 挂说明与入口；开着或没读到 ⇒ 不挂", async () => {
    expect(
      (await renderSettled()).queryAll((n) => n.props["testID"] === "bot-detail-trading-off"),
    ).toHaveLength(0);
    mocks.delegations = { data: { delegations: [], pendingRequest: null } };
    const container = await renderSettled();
    expect(one(container, "bot-detail-trading-off")).toBeDefined();
    act(() => (one(container, "bot-detail-trading-settings").props["onPress"] as () => void)());
    expect(mocks.push).toHaveBeenCalledWith("/bot-trading");
    // 关着时连接级别照常可改
    expect(one(container, "bot-detail-connection-hl")).toBeDefined();
  });
});

describe("BotDetailScreen · Strategies（SIGLA-2190）", () => {
  const item = (id: string, overrides: Record<string, unknown> = {}) => ({
    script: { id, name: `Strategy ${id}`, description: "", createdAt: 0 },
    latestVersion: { number: 1, createdAt: 0 },
    performance: { live: null, paper: null },
    activeRuns: [],
    latestBacktest: null,
    bot: { botId: "b1", threadId: null },
    templateId: null,
    ...overrides,
  });

  it("有这个 bot 建的策略：一区列出（行同策略列表），点行进策略页，See all 进按这个 bot 筛过的列表", async () => {
    mocks.strategies = { data: { scripts: [item("s1"), item("s2")], summary: {} } };
    const container = await renderSettled();

    const rows = container.queryAll((node) => node.type === "StrategyListRow");
    expect(rows.map((row) => (row.props["row"] as { id: string }).id)).toEqual(["s1", "s2"]);
    act(() => (rows[1]!.props["onPress"] as () => void)());
    expect(mocks.push).toHaveBeenCalledWith({ pathname: "/strategy", params: { id: "s2" } });

    act(() => (one(container, "bot-detail-strategies-all").props["onPress"] as () => void)());
    expect(mocks.push).toHaveBeenCalledWith({ pathname: "/strategies", params: { bot: "b1" } });
  });

  it("没有（或还没读到）：不显示这一区", async () => {
    expect(
      (await renderSettled()).queryAll((node) => node.props["testID"] === "bot-detail-strategies"),
    ).toEqual([]);
    mocks.strategies = { data: { scripts: [], summary: {} } };
    expect(
      (await renderSettled()).queryAll((node) => node.props["testID"] === "bot-detail-strategies"),
    ).toEqual([]);
  });
});
