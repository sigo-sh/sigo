// 策略摘要弹层（SIGLA-2189，稿 `mobile-bot-chat-sheet-strategy`；2026-11-18 策略 UI 评审第 4 批）：在对话里点回测卡主体弹出。名字 ·
// 出处一行（Created by <Bot> · 建于何时）+「策略归你」小字 · 运行表现（按模式合计，刚启动 / 暂停的另起一句；还没开跑写 Not running）·
// 最新回测（点进完整报告）· Open strategy 进策略页。结局交回宿主，在原生关闭完成后导航。
import { act, createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { botRuntimeSlot } from "@sigla/bot";
import { createTestBotRuntime } from "@sigla/bot/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { strategyRuntimeSlot, type BacktestRecord, type StrategyDetail } from "@sigla/strategy";
import { createTestStrategyOwnerSession, createTestStrategyRuntime } from "@sigla/strategy/testing";

import { StrategySummaryBody } from "./StrategySummarySheet";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  detail: undefined as unknown,
  history: [] as unknown[],
  bots: undefined as unknown,
}));

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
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
  return {
    useLingui: () => ({
      _: translate,
      i18n: { _: translate, locale: "en-US", number: (value: number) => String(value) },
    }),
    Trans: (props: { message?: string; id?: string; values?: Record<string, string> }) =>
      translate(props),
  };
});
vi.mock("./DetailSections", () => ({ LatestBacktestCard: "LatestBacktestCard" }));
vi.mock("./DetailRunningPerformance", () => ({ ModeTotals: "ModeTotals" }));
vi.mock("./StrategyInfo", () => ({
  SectionHeader: ({ title, trailing }: { title: string; trailing?: ReactNode }) =>
    createElement("SectionHeader", { title }, trailing),
}));
vi.mock("../bot/BotAvatar", () => ({ BotAvatar: "BotAvatar" }));
vi.mock("../../ui", () => {
  const passthrough = (name: string) =>
    function Passthrough({ children, ...props }: { children?: ReactNode }) {
      return createElement(name, props, children);
    };
  return {
    Button: (props: Record<string, unknown>) => createElement("Button", props),
    Card: passthrough("Card"),
    LoadingPanel: "LoadingPanel",
    SheetHeader: "SheetHeader",
    SheetScrollView: passthrough("SheetScrollView"),
    StatePanel: "StatePanel",
  };
});

/** 线上形状的 bot（时间戳是 ISO 串）。 */
const wireBot = (botId: string, name: string) => ({
  botId,
  name,
  instructions: "",
  templateKey: null,
  notificationsMuted: false,
  lastMessageAt: null,
  lastMessagePreview: null,
  unread: false,
  avatar: { shape: "bell", color: "amber" },
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
});

// 真 `useBots` 跑在假 apps/bot 上（ADR-0323 §5）：`mocks.bots` 为 undefined = 列表还没到（端点永不落定）。
const botFake = createTestBotRuntime({
  routes: {
    "GET /bots": () =>
      mocks.bots === undefined ? new Promise<never>(() => undefined) : { bots: mocks.bots },
  },
});
let restoreFetch: () => void = () => undefined;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// 10:05 UTC：1h 部署在 10:00 收过一根，下一根 11:00
const NOW = Date.UTC(2026, 10, 13, 10, 5);

const CONFIG = {
  coin: "ETH",
  interval: "1h",
  leverage: 2,
  initialCapital: "10000",
  params: {},
  costs: { slippageBps: 5, hlFeeRate: "0.00045" },
};

const run = (overrides: Record<string, unknown>) => ({
  deployment: {
    id: "d1",
    mode: "paper",
    scriptId: "s1",
    versionId: "v1",
    status: "running",
    pauseReason: null,
    stopReason: null,
    startedAt: NOW - DAY,
    stoppedAt: null,
    config: CONFIG,
    provenance: null,
    ...overrides,
  },
  equity: "9888",
  netPnl: "-112",
  returnPct: "-1.12",
  todayPnl: "0",
  curve: [],
});

const DETAIL = {
  script: { id: "s1", name: "ETH RSI dip", description: "", createdAt: NOW - DAY },
  versions: [
    {
      id: "v1",
      number: 1,
      createdAt: NOW - DAY,
      provenance: { kind: "bot", botId: "b1", threadId: "bot-b1" },
    },
  ],
  runConfigs: [],
  bot: { botId: "b1", threadId: "bot-b1" },
  performance: { live: null, paper: null },
  deploymentRuns: [],
  stoppedDeployments: 0,
} as unknown as StrategyDetail;

const LATEST = { id: "bt2", versionId: "v1" } as unknown as BacktestRecord;

/** 策略详情与回测历史走真 hook：fake runtime 的两个端点回 `mocks` 里的摆设；渲染后等它们落定。 */
async function render(
  onExit = vi.fn(),
  botId = "b1",
): Promise<{ root: TestInstance; onExit: typeof onExit }> {
  const runtime = createTestStrategyRuntime({
    api: {
      getStrategy: () => Promise.resolve(mocks.detail as StrategyDetail),
      listBacktests: () =>
        Promise.resolve({ items: mocks.history as BacktestRecord[], nextBefore: null }),
    },
  });
  const renderer = createRoot({ textComponentTypes: ["Text", "Button"] });
  act(() =>
    renderer.render(
      <QueryClientProvider client={new QueryClient()}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(strategyRuntimeSlot, runtime),
            bindRuntime(botRuntimeSlot, botFake.runtime),
          ]}
        >
          <StrategySummaryBody
            subject={{ scriptId: "s1", scriptName: "ETH RSI dip" }}
            session={createTestStrategyOwnerSession()}
            botId={botId}
            demand={ACTIVE_MARKET_DATA_DEMAND}
            onExit={onExit}
          />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  for (let tick = 0; tick < 10; tick += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
  return { root: renderer.container, onExit };
}

const text = (root: TestInstance) =>
  root
    .queryAll((node) => node.type === "Text")
    .map((node) => node.children.join(""))
    .join("\n");

beforeEach(() => {
  // 只假时钟：假 apps/bot 的 `fetch` 经 Response 流 + ky 解码，要真的定时器 / 宏任务才走得完
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  mocks.detail = DETAIL;
  mocks.history = [LATEST];
  mocks.bots = [wireBot("b1", "Morning Brief")];
  restoreFetch = botFake.installFetch();
});

afterEach(() => {
  restoreFetch();
  vi.useRealTimers();
});

describe("StrategySummaryBody", () => {
  it("名字与出处一行（Created by · 建于何时）+「策略归你」小字；还没开跑给一句", async () => {
    const { root } = await render();
    expect(root.queryAll((node) => node.type === "SheetHeader")[0]?.props.title).toBe(
      "ETH RSI dip",
    );
    const all = text(root);
    expect(all).toContain("Created by Morning Brief");
    expect(all).toContain("It’s yours, even if you delete Morning Brief.");
    // 说明串最多两段：不再写 in this conversation 与版本数
    expect(all).not.toContain("in this conversation");
    expect(all).toContain("Not running");
    expect(all).toContain("Confirm paper trading in the chat to start.");
    expect(root.queryAll((node) => node.type === "ModeTotals")).toHaveLength(0);
  });

  it("在跑：按模式合计（只列有数据的模式）；刚启动还没收过一根、暂停中的各一句小字，写在该模式的合计里", async () => {
    const totals = { netPnl: "-112", returnPct: "-1.12", todayPnl: "0" };
    mocks.detail = {
      ...DETAIL,
      performance: { live: null, paper: totals },
      deploymentRuns: [
        run({ id: "d2", startedAt: NOW - 60_000 }),
        run({ id: "d1", status: "paused", pauseReason: "user" }),
      ],
    };
    const { root } = await render();
    const modes = root.queryAll((node) => node.type === "ModeTotals");
    expect(modes.map((node) => node.props.mode)).toEqual(["paper"]);
    expect(modes[0]?.props.totals).toBe(totals);
    // 小字写进 Paper 那块合计里（不另起分隔线），不再带模式前缀
    expect(modes[0]?.props.notes).toEqual([
      "Trades from the next 1h close.",
      "Paused · You paused it",
    ]);
    expect(text(root)).not.toContain("Not running");
  });

  it("最新回测点进完整报告；Open strategy 进策略页", async () => {
    const { root, onExit } = await render();
    const card = root.queryAll((node) => node.type === "LatestBacktestCard")[0];
    expect(card?.props.record).toBe(LATEST);
    expect(card?.props.versionNumber).toBe(1);
    act(() => (card?.props.onPress as () => void)());
    expect(onExit).toHaveBeenCalledWith({ kind: "report", backtestId: "bt2" });
    const open = root.queryAll(
      (node) => node.type === "Button" && node.props.children === "Open strategy",
    )[0];
    act(() => (open?.props.onPress as () => void)());
    expect(onExit).toHaveBeenCalledWith({ kind: "strategy" });
  });

  it("Bot 列表还没到时只写建于何时，不说成「已删」；到了却找不到才写已删", async () => {
    mocks.bots = undefined;
    const loading = text((await render()).root);
    expect(loading).not.toContain("Created by");
    expect(loading).toContain("Created ");
    mocks.bots = [];
    expect(text((await render()).root)).toContain("Created by a deleted bot");
  });
});
