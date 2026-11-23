import type { Page } from "@playwright/test";

/**
 * apps/strategy 的确定性 mock（SIGLA-1881 / SIGLA-1882）：本地 strategy origin（`SIGLA_DEV_BACKEND=local` → :8789）的读面，
 * 一条策略（两个版本、一次回测）+ 一个运行中的模拟部署。users 会话由 `installBotThreadMock` 接管（同一套 SIWE mock）。
 * 只覆盖策略页 → 部署页的装配旅程要读的端点；没认领的路径回 404，写端点不在这里。
 */

const STRATEGY_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1):8789\//;
const DAY = 86_400_000;
const NOW = Date.parse("2026-11-10T08:00:00Z");

export const MOCK_SCRIPT_ID = "11111111-1111-4111-8111-111111111111";
export const MOCK_DEPLOYMENT_ID = "22222222-2222-4222-8222-222222222222";
const V1 = "33333333-3333-4333-8333-333333333331";
const V2 = "33333333-3333-4333-8333-333333333332";
const RUN_CONFIG = "44444444-4444-4444-8444-444444444444";
const BACKTEST = "55555555-5555-4555-8555-555555555555";

const PARAMS = [
  { kind: "int", title: "RSI length", defval: 14, minval: 2, maxval: 100 },
  { kind: "float", title: "Oversold level", defval: 30 },
] as const;

const SOURCE_V1 = [
  "// RSI reversion: buy the dip when RSI is oversold.",
  'const length = input.int("RSI length", 14, { minval: 2, maxval: 100 });',
  'const oversold = input.float("Oversold level", 30);',
  "const rsi = ta.rsi(close, length);",
  'if (ta.crossunder(rsi, oversold)) strategy.entry("long", "long");',
].join("\n");
const SOURCE_V2 = `${SOURCE_V1}\n// verify edit`;

const CONFIG = {
  coin: "BTC",
  interval: "4h",
  leverage: 2,
  initialCapital: "10000",
  params: { "RSI length": 14, "Oversold level": 30 },
  costs: { slippageBps: 5, hlFeeRate: "0.00045" },
};

const version = (id: string, number: number, source: string) => ({
  id,
  scriptId: MOCK_SCRIPT_ID,
  number,
  createdAt: NOW - (3 - number) * DAY,
  dslVersion: 1,
  origin:
    number === 1 ? { kind: "official_template", templateId: "rsi-reversion" } : { kind: "user" },
  params: PARAMS,
  provenance: number === 1 ? null : { kind: "user" },
  source,
});

const tradeStats = {
  tradeCount: 4,
  winningTrades: 3,
  losingTrades: 1,
  winRatePct: "75.0000",
  payoffRatio: "1.2000",
  profitFactor: "3.6000",
  netPnl: "182.4",
};

const deployment = {
  id: MOCK_DEPLOYMENT_ID,
  mode: "paper",
  scriptId: MOCK_SCRIPT_ID,
  versionId: V2,
  runConfigId: RUN_CONFIG,
  config: CONFIG,
  status: "running",
  pauseReason: null,
  stopReason: null,
  startedAt: NOW - 2 * DAY,
  stoppedAt: null,
  cursor: NOW - 4 * 3_600_000,
  lastClose: "98420",
  nextRunAt: NOW + 3_600_000,
  maxDrawdownPct: "25",
  peakEquity: "10240",
  consecutiveErrors: 0,
  muted: false,
  engineVersion: "2026.11.6.1",
  provenance: { kind: "user" },
};

const curve = [0, 1, 2].map((n) => ({
  time: NOW - (2 - n) * DAY,
  equity: String(10_000 + n * 91.2),
  buyAndHold: String(10_000 + n * 40),
}));

const run = {
  deployment,
  equity: "10182.4",
  netPnl: "182.4",
  returnPct: "1.8240",
  todayPnl: "91.2",
  curve: curve.map(({ time, equity }) => ({ time, equity })),
};

const strategyDetail = {
  script: {
    id: MOCK_SCRIPT_ID,
    name: "RSI reversion",
    description: "Buys when RSI drops below the oversold level and sells once it recovers.",
    createdAt: NOW - 3 * DAY,
  },
  versions: [version(V1, 1, SOURCE_V1), version(V2, 2, SOURCE_V2)].map(
    ({ source: _source, ...summary }) => summary,
  ),
  runConfigs: [
    {
      id: RUN_CONFIG,
      scriptId: MOCK_SCRIPT_ID,
      createdAt: NOW - DAY,
      updatedAt: NOW - DAY,
      config: CONFIG,
    },
  ],
  bot: null,
  performance: {
    live: null,
    paper: {
      deployments: 1,
      capital: "10000",
      equity: "10182.4",
      netPnl: "182.4",
      returnPct: "1.8240",
      todayPnl: "91.2",
      curve: run.curve,
    },
  },
  deploymentRuns: [run],
  stoppedDeployments: 0,
};

const backtest = {
  id: BACKTEST,
  versionId: V2,
  runConfigId: RUN_CONFIG,
  config: CONFIG,
  requestedRange: { from: NOW - 365 * DAY, to: NOW },
  range: { from: NOW - 365 * DAY, to: NOW },
  truncated: false,
  dataRevision: 3,
  engineVersion: "2026.11.6.1",
  createdAt: NOW - DAY,
  outcome: {
    status: "completed",
    result: {
      summary: {
        ...tradeStats,
        initialCapital: "10000",
        finalEquity: "11842.3",
        totalReturnPct: "18.4230",
        maxDrawdownPct: "9.8700",
        annualizedReturnPct: "18.4230",
        sharpeRatio: "1.4200",
        sortinoRatio: "2.1000",
        calmarRatio: "1.8700",
        long: tradeStats,
        short: { ...tradeStats, tradeCount: 0, winningTrades: 0, losingTrades: 0, netPnl: "0" },
        buyAndHold: { finalEquity: "10800", returnPct: "8.0000" },
        fees: { hl: "12.4", builder: "2.1", total: "14.5" },
        funding: "-3.2",
        liquidations: 0,
      },
    },
  },
};

const performance = {
  stats: {
    ...tradeStats,
    annualizedReturnPct: null,
    sharpeRatio: null,
    sortinoRatio: null,
    calmarRatio: null,
    initialCapital: "10000",
    equity: "10182.4",
    totalReturnPct: "1.8240",
    maxDrawdownPct: "0.5600",
    long: tradeStats,
    short: { ...tradeStats, tradeCount: 0, winningTrades: 0, losingTrades: 0, netPnl: "0" },
  },
  distribution: [
    { from: "-50", to: "0", count: 1 },
    { from: "0", to: "50", count: 1 },
    { from: "50", to: "100", count: 2 },
  ],
  daily: [
    { day: NOW - 2 * DAY, pnl: "0" },
    { day: NOW - DAY, pnl: "91.2" },
    { day: NOW, pnl: "91.2" },
  ],
};

const deploymentView = {
  deployment,
  account: {
    cash: "10182.4",
    equity: "10182.4",
    fees: { hl: "4.2", builder: "0.9" },
    funding: "-0.6",
    position: null,
  },
  events: [{ kind: "resumed", time: NOW - DAY }],
  engineUpgrades: [],
};

/**
 * 一个运行中的实盘部署（SIGLA-2054）：成交与交易已按 HL 实收结算，回执成交带 `settlement`。最新一笔回执成交还没对账（暂记），
 * 更早一笔 IOC 只成交了一部分；中间一笔是交易所上触发的止盈（本来就是实收，不带结算）。
 */
export const MOCK_LIVE_DEPLOYMENT_ID = "66666666-6666-4666-8666-666666666666";
const liveDeployment = {
  ...deployment,
  id: MOCK_LIVE_DEPLOYMENT_ID,
  mode: "live",
  config: { ...CONFIG, interval: "1h", leverage: 3, initialCapital: "5000" },
  peakEquity: "5040",
};
const liveView = {
  ...deploymentView,
  deployment: liveDeployment,
  account: {
    cash: "5012.8",
    equity: "5012.8",
    fees: { hl: "5.95", builder: "3.27" },
    funding: "-0.31",
    position: null,
  },
};
const HOUR = 3_600_000;
const ioc = (time: number, side: "buy" | "sell", action: "open" | "close", size: string) => ({
  time,
  orderId: "L",
  action,
  side,
  price: "112480",
  size,
  notional: "4724.16",
  hlFee: "0",
  builderFee: "0",
  trigger: "market",
  reason: null,
});
const liveFills = [
  {
    kind: "fill",
    seq: 12,
    time: NOW - HOUR,
    fill: ioc(NOW - HOUR, "buy", "open", "0.042"),
    settlement: { provisional: true, requestedSize: null },
  },
  {
    kind: "fill",
    seq: 9,
    time: NOW - 10 * HOUR,
    fill: {
      ...ioc(NOW - 10 * HOUR, "sell", "close", "0.038"),
      orderId: "tp",
      price: "111215",
      notional: "4226.17",
      hlFee: "1.9",
      builderFee: "1.06",
      trigger: "take_profit",
    },
  },
  {
    kind: "fill",
    seq: 4,
    time: NOW - 18 * HOUR,
    fill: {
      ...ioc(NOW - 18 * HOUR, "buy", "open", "0.038"),
      price: "108940",
      hlFee: "1.86",
      builderFee: "1.03",
    },
    settlement: { provisional: false, requestedSize: "0.041" },
  },
];
const liveTrades = [
  {
    kind: "trade",
    seq: 10,
    time: NOW - 10 * HOUR,
    trade: {
      entryId: "L",
      direction: "long",
      size: "0.038",
      entryTime: NOW - 18 * HOUR,
      entryPrice: "108940",
      exitTime: NOW - 10 * HOUR,
      exitPrice: "111215",
      grossPnl: "86.45",
      // 平仓回执对上实收后的数（回执暂记时是 1.86 / 1.03 / +83.44）
      hlFee: "3.76",
      builderFee: "2.09",
      funding: "-0.12",
      forfeitedMargin: "0",
      netPnl: "80.48",
      mae: "0",
      mfe: "90",
      maePct: "0",
      mfePct: "2.1",
      entryReason: null,
      exitOrderId: "X",
      exitTrigger: "market",
      exitReason: null,
    },
  },
];

/** 部署列表（`status=active`）：交易页按币挑实盘部署出提示（SIGLA-2055）。实盘部署在 BTC 上，持多仓。 */
const activeDeployments = [
  {
    deployment: liveDeployment,
    account: {
      ...liveView.account,
      position: {
        entryId: "L",
        direction: "long",
        size: "0.042",
        entryTime: NOW - HOUR,
        entryPrice: "112480",
        unrealizedPnl: "0",
      },
    },
    scriptName: "RSI reversion",
    versionNumber: 2,
  },
];

export interface StrategyMock {
  /** 收到的请求（`METHOD path`）。 */
  readonly requests: readonly string[];
}

export async function installStrategyMock(page: Page): Promise<StrategyMock> {
  const requests: string[] = [];
  await page.route(STRATEGY_ORIGIN, async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204 });
    const url = new URL(request.url());
    // 客户端路由带版本前缀（ADR-0319 §3）：去掉 `/v1` 再按路径分派；没带的一律 404（旧路径已下线）
    if (!url.pathname.startsWith("/v1/"))
      return route.fulfill({ status: 404, json: { error: "NOT_FOUND" } });
    const path = url.pathname.slice("/v1".length);
    requests.push(`${request.method()} ${path}`);
    if (request.method() !== "GET")
      return route.fulfill({ status: 405, json: { error: "METHOD_NOT_ALLOWED" } });
    switch (path) {
      case `/scripts/${MOCK_SCRIPT_ID}`:
        return route.fulfill({ json: strategyDetail });
      case `/scripts/${MOCK_SCRIPT_ID}/backtests`:
        return route.fulfill({ json: { backtests: [backtest], nextBefore: null } });
      case `/versions/${V1}`:
        return route.fulfill({ json: { version: version(V1, 1, SOURCE_V1) } });
      case `/versions/${V2}`:
        return route.fulfill({ json: { version: version(V2, 2, SOURCE_V2) } });
      case "/templates":
        return route.fulfill({ json: { templates: [] } });
      case "/quota":
        return route.fulfill({
          json: {
            backtests: { used: 1, limit: 100, resetsAt: NOW + DAY },
            deployments: { active: 1, limit: 10 },
          },
        });
      case `/deployments/${MOCK_DEPLOYMENT_ID}`:
        return route.fulfill({ json: deploymentView });
      case `/deployments/${MOCK_DEPLOYMENT_ID}/equity`:
        return route.fulfill({
          json: {
            equityCurve: curve.map(({ time, equity }) => ({ time, equity, buyAndHold: equity })),
          },
        });
      case `/deployments/${MOCK_DEPLOYMENT_ID}/performance`:
        return route.fulfill({ json: { performance } });
      case `/deployments/${MOCK_DEPLOYMENT_ID}/events`:
        return route.fulfill({ json: { events: [], nextBefore: null } });
      case "/deployments":
        return route.fulfill({
          json: {
            deployments: url.searchParams.get("status") === "active" ? activeDeployments : [],
            nextBefore: null,
          },
        });
      case `/deployments/${MOCK_LIVE_DEPLOYMENT_ID}`:
        return route.fulfill({ json: liveView });
      case `/deployments/${MOCK_LIVE_DEPLOYMENT_ID}/equity`:
        return route.fulfill({ json: { equityCurve: [] } });
      case `/deployments/${MOCK_LIVE_DEPLOYMENT_ID}/performance`:
        return route.fulfill({ json: { performance } });
      case `/deployments/${MOCK_LIVE_DEPLOYMENT_ID}/events`: {
        const kinds = url.searchParams.getAll("kind");
        const events = [...liveFills, ...liveTrades].filter((event) => kinds.includes(event.kind));
        return route.fulfill({ json: { events, nextBefore: null } });
      }
      default:
        return route.fulfill({ status: 404, json: { error: "NOT_FOUND" } });
    }
  });
  return { requests };
}
