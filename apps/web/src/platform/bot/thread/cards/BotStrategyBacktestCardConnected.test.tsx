// @vitest-environment jsdom
// 对话里的回测卡（SIGLA-2189，稿 `web-bot-chat` thread = strategy / drawer）：Full report 进这次回测的报告；Paper trade 拉起策略页同一个
// 「启动模拟」弹窗、默认照这次回测的版本与运行配置；点卡片主体从右侧打开策略抽屉（出处、运行表现模式合计、最新回测四个数整块进报告，
// 底部 Open strategy 进策略页）。失败的回测只给 Full report，失败原因写人话。
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type StrategyBacktestCard } from "@sigla/agent-tooling";
import { botRuntimeSlot } from "@sigla/bot";
import { createTestBotOwnerSession, createTestBotRuntime } from "@sigla/bot/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import {
  strategyRuntimeSlot,
  type BacktestRecord,
  type Deployment,
  type QuotaUsage,
  type RunConfig,
  type StrategyDetail,
} from "@sigla/strategy";
import { createTestStrategyRuntime } from "@sigla/strategy/testing";

import { fireEvent, render, screen, waitFor, within } from "@/platform/i18n/renderWithI18n.fixture";

import { BotStrategyBacktestCardConnected } from "./BotStrategyBacktestCardConnected";

const mocks = vi.hoisted(() => ({
  detail: undefined as unknown,
  record: undefined as unknown,
  history: [] as unknown[],
  start: vi.fn(),
  navigate: vi.fn(),
  bots: undefined as unknown,
}));

vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ locale: "en" }),
  useNavigate: () => mocks.navigate,
  Link: ({
    to,
    params,
    search,
    children,
    ...props
  }: {
    to: string;
    params: Record<string, string>;
    search?: { id?: string };
    children: ReactNode;
  }) => (
    <a
      href={
        Object.entries(params).reduce((path, [key, value]) => path.replace(`$${key}`, value), to) +
        (search?.id === undefined ? "" : `?id=${search.id}`)
      }
      {...props}
    >
      {children}
    </a>
  ),
}));
vi.mock("@/platform/bot/BotAvatar", () => ({ BotAvatar: () => <span /> }));

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 13, 9, 0);

const CONFIG: RunConfig = {
  coin: "ETH",
  interval: "1h",
  leverage: 2,
  initialCapital: "10000",
  params: { "RSI length": 14 },
  costs: { slippageBps: 5, hlFeeRate: "0.00045" },
};

const CARD: StrategyBacktestCard = {
  kind: "strategy.backtest",
  backtestId: "bt1",
  strategyId: "s1",
  strategyName: "ETH RSI dip buyer",
  versionNumber: 1,
  coin: "ETH",
  interval: "1h",
  leverage: 2,
  from: "2026-05-04T00:00:00.000Z",
  to: "2026-11-04T00:00:00.000Z",
  truncated: false,
  status: "completed",
  totalReturnPct: "5.1200",
  maxDrawdownPct: "7.4000",
  winRatePct: "61.5000",
  tradeCount: 13,
  buyAndHoldReturnPct: "-8.3000",
  liquidations: 0,
  equity: ["10000", "10512"],
  error: null,
};

const FAILED_CARD: StrategyBacktestCard = {
  ...CARD,
  status: "failed",
  totalReturnPct: null,
  maxDrawdownPct: null,
  winRatePct: null,
  tradeCount: null,
  buyAndHoldReturnPct: null,
  liquidations: null,
  equity: [],
  error: { code: "runtime_error", line: 4, column: 7 },
};

const summary = (overrides: Record<string, unknown> = {}) => ({
  totalReturnPct: "6.71",
  maxDrawdownPct: "5.94",
  winRatePct: "60",
  tradeCount: 15,
  profitFactor: "1.62",
  buyAndHold: { finalEquity: "9170", returnPct: "-8.3" },
  ...overrides,
});

const record = (id: string, versionId: string, runConfigId: string, createdAt: number) =>
  ({
    id,
    versionId,
    runConfigId,
    config: CONFIG,
    requestedRange: { from: createdAt - 183 * DAY, to: createdAt },
    range: { from: createdAt - 183 * DAY, to: createdAt },
    truncated: false,
    createdAt,
    outcome: { status: "completed", result: { summary: summary() } },
  }) as unknown as BacktestRecord;

const DETAIL = {
  script: {
    id: "s1",
    name: "ETH RSI dip buyer",
    description: "Buy RSI(14) under 30, sell at 50",
    createdAt: NOW - 9 * DAY,
  },
  versions: [
    {
      id: "v1",
      number: 1,
      createdAt: NOW - 9 * DAY,
      provenance: { kind: "bot", botId: "b1", threadId: "bot-b1" },
    },
    { id: "v2", number: 2, createdAt: NOW - DAY, provenance: { kind: "user" } },
  ],
  runConfigs: [{ id: "rc1", config: CONFIG }],
  bot: { botId: "b1", threadId: "bot-b1" },
  // 合计含暂停中的部署（同策略页）
  performance: {
    live: null,
    paper: { netPnl: "-112", returnPct: "-1.12", todayPnl: "0", deployments: 1 },
  },
  deploymentRuns: [
    {
      deployment: {
        id: "d1",
        mode: "paper",
        scriptId: "s1",
        versionId: "v2",
        status: "paused",
        pauseReason: "user",
        stopReason: null,
        startedAt: NOW - 9 * DAY,
        stoppedAt: null,
        config: CONFIG,
        provenance: { kind: "bot", botId: "b1", threadId: "bot-b1" },
      },
      equity: "9888",
      netPnl: "-112",
      returnPct: "-1.12",
      todayPnl: "0",
      curve: [
        { time: NOW - 9 * DAY, equity: "10000" },
        { time: NOW, equity: "9888" },
      ],
    },
  ],
  stoppedDeployments: 0,
} as unknown as StrategyDetail;

const SESSION = createTestBotOwnerSession();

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

/** 策略详情 / 回测 / 历史 / 配额 / 启动走真 hook：fake runtime 的端点回 `mocks` 里的摆设。 */
function renderCard(card: StrategyBacktestCard = CARD) {
  const runtime = createTestStrategyRuntime({
    api: {
      getStrategy: () => Promise.resolve(mocks.detail as StrategyDetail),
      getBacktest: () => Promise.resolve(mocks.record as BacktestRecord),
      listBacktests: () =>
        Promise.resolve({ items: mocks.history as BacktestRecord[], nextBefore: null }),
      getQuota: () =>
        Promise.resolve({ deployments: { active: 1, limit: 10 } } as unknown as QuotaUsage),
      startDeployment: mocks.start,
    },
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
          bindRuntime(strategyRuntimeSlot, runtime),
          bindRuntime(botRuntimeSlot, botFake.runtime),
        ]}
      >
        <BotStrategyBacktestCardConnected card={card} session={SESSION} botId="b1" />
      </RuntimeRegistryProvider>
    </QueryClientProvider>,
  );
}

/** 抽屉先出骨架、策略详情经 fake runtime 异步到达后才出正文：等到标题再断言。 */
async function openedDrawer(): Promise<HTMLElement> {
  const drawer = await screen.findByTestId("strategy-summary-drawer");
  await within(drawer).findByRole("heading", { name: "ETH RSI dip buyer" });
  return drawer;
}

beforeEach(() => {
  restoreFetch = botFake.installFetch();
  mocks.bots = [wireBot("b1", "Morning Brief")];
  mocks.detail = DETAIL;
  // 卡片是 v1 的旧回测；最新一次是 v2 的
  mocks.record = record("bt1", "v1", "rc0", NOW - 9 * DAY);
  mocks.history = [record("bt2", "v2", "rc1", NOW - DAY), mocks.record];
  mocks.start.mockReset();
  mocks.start.mockResolvedValue({ id: "d9", scriptId: "s1" } as Deployment);
});

afterEach(() => restoreFetch());

describe("BotStrategyBacktestCardConnected", () => {
  it("完成的回测：Full report 进这次回测的报告，另有 Paper trade", () => {
    renderCard();
    const card = screen.getByTestId("bot-card-strategy.backtest:bt1");
    expect(within(card).getByRole("link", { name: "Full report" }).getAttribute("href")).toBe(
      "/en/strategies/s1/backtest?id=bt1",
    );
    expect(within(card).getByRole("button", { name: "Paper trade" })).toBeTruthy();
  });

  it("失败的回测只给 Full report，不给 Paper trade", () => {
    renderCard(FAILED_CARD);
    const card = screen.getByTestId("bot-card-strategy.backtest:bt1");
    expect(within(card).getByRole("link", { name: "Full report" })).toBeTruthy();
    expect(within(card).queryByRole("button", { name: "Paper trade" })).toBeNull();
  });

  it("Paper trade 拉起「启动模拟」弹窗，默认照这次回测的版本与运行配置开（不是最新版本）", async () => {
    renderCard();
    fireEvent.click(screen.getByRole("button", { name: "Paper trade" }));
    const dialog = await screen.findByTestId("strategy-start-dialog");
    expect(dialog.textContent).toContain("Uses the parameters from your");
    await waitFor(() =>
      expect(within(dialog).getByTestId("strategy-start-confirm")).toHaveProperty(
        "disabled",
        false,
      ),
    );
    fireEvent.click(within(dialog).getByTestId("strategy-start-confirm"));
    await waitFor(() =>
      expect(mocks.start).toHaveBeenCalledWith({
        versionId: "v1",
        runConfigId: "rc0",
        capital: "10000",
      }),
    );
    // 启动成功：关弹窗、进部署页
    await waitFor(() => expect(screen.queryByTestId("strategy-start-dialog")).toBeNull());
    expect(mocks.navigate).toHaveBeenCalledWith({
      to: "/$locale/strategies/$scriptId/deployments/$deploymentId",
      params: { locale: "en", scriptId: "s1", deploymentId: "d9" },
    });
  });

  it("卡片：标题 = 市场 · 区间，副行 = 策略名 · 版本，4 个数", () => {
    renderCard();
    const card = screen.getByTestId("bot-card-strategy.backtest:bt1");
    expect(card.textContent).toContain("ETH · 1h · 2x · Last");
    expect(card.textContent).toContain("ETH RSI dip buyer · v1");
    for (const label of ["Return", "Max drawdown", "Win rate", "Trades"]) {
      expect(card.textContent).toContain(label);
    }
    expect(card.textContent).not.toContain("Buy & hold");
  });

  it("失败的回测写人话，不露错误码", () => {
    renderCard(FAILED_CARD);
    const card = screen.getByTestId("bot-card-strategy.backtest:bt1");
    expect(card.textContent).toContain("Backtest failed");
    expect(card.textContent).toContain("Script error");
  });

  it("点卡片主体打开策略抽屉：出处、运行表现模式合计、最新回测四个数整块进报告，底部 Open strategy", async () => {
    renderCard();
    fireEvent.click(screen.getByRole("button", { name: "Open ETH RSI dip buyer details" }));
    const drawer = await openedDrawer();
    expect(within(drawer).getByRole("heading", { name: "ETH RSI dip buyer" })).toBeTruthy();
    // Bot 列表经假 apps/bot 异步到达
    await waitFor(() => expect(drawer.textContent).toContain("Created by"));
    expect(drawer.textContent).toContain("Morning Brief");
    expect(drawer.textContent).toContain("Buy RSI(14) under 30, sell at 50");

    const runs = within(drawer).getByTestId("strategy-summary-runs");
    expect(runs.textContent).toContain("Paper");
    expect(runs.textContent).toContain("Net PnL");
    expect(runs.textContent).toContain("-1.12%");
    expect(runs.textContent).toContain("1 paused");

    const backtest = within(drawer).getByTestId("strategy-summary-backtest");
    for (const [label, value] of [
      ["Return", "+6.71%"],
      ["Max drawdown", "5.94%"],
      ["Win rate", "60.00%"],
      ["Trades", "15"],
    ]) {
      expect(backtest.textContent).toContain(`${label}${value}`);
    }
    expect(backtest.textContent).not.toContain("Buy & hold");
    expect(
      within(drawer)
        .getByRole("link", { name: "Open the full backtest report" })
        .getAttribute("href"),
    ).toBe("/en/strategies/s1/backtest?id=bt2");
    expect(within(drawer).queryByTestId("strategy-summary-versions")).toBeNull();
    expect(within(drawer).getByRole("link", { name: "Open strategy" }).getAttribute("href")).toBe(
      "/en/strategies/s1",
    );
  });

  it("没有在跑的部署时，抽屉给一句还没开跑", async () => {
    mocks.detail = { ...DETAIL, deploymentRuns: [], performance: { live: null, paper: null } };
    renderCard();
    fireEvent.click(screen.getByRole("button", { name: "Open ETH RSI dip buyer details" }));
    const drawer = await openedDrawer();
    expect(drawer.textContent).toContain("Not running");
    expect(drawer.textContent).toContain("Start paper trading to track it here.");
    expect(within(drawer).getByTestId("strategy-summary-runs").querySelector("dl")).toBeNull();
  });

  it("Bot 列表还没到时先不出出处行，不说成「已删」", async () => {
    mocks.bots = undefined;
    renderCard();
    fireEvent.click(screen.getByRole("button", { name: "Open ETH RSI dip buyer details" }));
    const drawer = await openedDrawer();
    expect(drawer.textContent).not.toContain("Created by");
    expect(drawer.textContent).toContain("Buy RSI(14) under 30, sell at 50");
  });

  it("Bot 列表到了却找不到建它的 Bot：写已删", async () => {
    mocks.bots = [];
    renderCard();
    fireEvent.click(screen.getByRole("button", { name: "Open ETH RSI dip buyer details" }));
    const drawer = await openedDrawer();
    await waitFor(() => expect(drawer.textContent).toContain("Created by a deleted bot"));
  });
});
