import type { z } from "zod";

import type * as views from "./views";

// 端点样例的响应体（由领域类型生成的最小合法值，`satisfies` 契约形状；兼容测试跨版本互解它们）。

export const EXAMPLE_STRATEGY_VERSION = {
  id: "3c9d1e2f-4a5b-4c6d-8e7f-0a1b2c3d4e5f",
  scriptId: "1b2c3d4e-5f60-4718-9a0b-1c2d3e4f5a6b",
  number: 1,
  createdAt: 1790000000000,
  dslVersion: 1,
  source: 'strategy.entry("long", "long");',
  compiled: "compiled-1",
  origin: { kind: "official_template", templateId: "templateId-1" },
  params: [],
  provenance: { kind: "bot", botId: "bot-1", threadId: "thread-1" },
} satisfies z.input<typeof views.strategyVersionSchema>;

export const EXAMPLE_STORED_RUN_CONFIG = {
  id: "3c9d1e2f-4a5b-4c6d-8e7f-0a1b2c3d4e5f",
  scriptId: "1b2c3d4e-5f60-4718-9a0b-1c2d3e4f5a6b",
  createdAt: 1790000000000,
  updatedAt: 1790000000000,
  config: {
    coin: "BTC",
    interval: "1m",
    leverage: 1,
    initialCapital: "0",
    params: {},
    costs: { slippageBps: 1, hlFeeRate: "0" },
  },
} satisfies z.input<typeof views.storedRunConfigSchema>;

export const EXAMPLE_BACKTEST_RECORD = {
  id: "3c9d1e2f-4a5b-4c6d-8e7f-0a1b2c3d4e5f",
  versionId: "2c3d4e5f-6071-4829-8b1c-2d3e4f5a6b7c",
  runConfigId: "5e6f7081-92a3-4b4c-8d5e-6f708192a3b4",
  config: {
    coin: "BTC",
    interval: "1m",
    leverage: 1,
    initialCapital: "0",
    params: {},
    costs: { slippageBps: 1, hlFeeRate: "0" },
  },
  requestedRange: { from: 1790000000000, to: 1790000000000 },
  range: { from: 1790000000000, to: 1790000000000 },
  truncated: false,
  dataRevision: 1,
  engineVersion: "engineVersion-1",
  createdAt: 1790000000000,
  outcome: {
    status: "completed",
    result: {
      coin: "BTC",
      interval: "1m",
      params: [],
      dslVersion: 1,
      engineVersion: "engineVersion-1",
      period: { from: 1790000000000, to: 1790000000000, bars: 1 },
      paramValues: {},
      summary: {
        initialCapital: "0",
        finalEquity: "0",
        totalReturnPct: "0",
        maxDrawdownPct: "0",
        annualizedReturnPct: "0",
        sharpeRatio: "sharpeRatio-1",
        sortinoRatio: "sortinoRatio-1",
        calmarRatio: "calmarRatio-1",
        long: {
          tradeCount: 1,
          winningTrades: 1,
          losingTrades: 1,
          winRatePct: "0",
          payoffRatio: "payoffRatio-1",
          profitFactor: "profitFactor-1",
          netPnl: "0",
        },
        short: {
          tradeCount: 1,
          winningTrades: 1,
          losingTrades: 1,
          winRatePct: "0",
          payoffRatio: "payoffRatio-1",
          profitFactor: "profitFactor-1",
          netPnl: "0",
        },
        buyAndHold: { finalEquity: "0", returnPct: "0" },
        fees: { hl: "0", builder: "0", total: "0" },
        funding: "0",
        liquidations: 1,
        tradeCount: 1,
        winningTrades: 1,
        losingTrades: 1,
        winRatePct: "0",
        payoffRatio: "payoffRatio-1",
        profitFactor: "profitFactor-1",
        netPnl: "0",
      },
      openPosition: {
        entryId: "entryId-1",
        direction: "long",
        size: "0",
        entryTime: 1790000000000,
        entryPrice: "0",
        unrealizedPnl: "0",
      },
    },
  },
} satisfies z.input<typeof views.backtestRecordSchema>;

export const EXAMPLE_BACKTEST_DETAILS = {
  equityCurve: [],
  trades: [],
  fills: [],
  skippedOrders: [],
} satisfies z.input<typeof views.backtestDetailsSchema>;

export const EXAMPLE_BACKTESTABLE_RANGE = {
  coin: "BTC",
  interval: "1m",
  funding: { from: 1790000000000, to: 1790000000000 },
  from: 1790000000000,
  to: 1790000000000,
} satisfies z.input<typeof views.backtestableRangeSchema>;

export const EXAMPLE_OFFICIAL_TEMPLATE_LISTING = {
  kind: "code",
  supersededBy: "trend-v2",
  source: 'strategy.entry("long", "long");',
  id: "3c9d1e2f-4a5b-4c6d-8e7f-0a1b2c3d4e5f",
  name: "Trend",
  description: "description-1",
  params: [],
} satisfies z.input<typeof views.officialTemplateSchema>;

export const EXAMPLE_QUOTA_USAGE = {
  backtests: { used: 1, limit: 1, resetsAt: 1790000000000 },
  deployments: { active: 1, limit: 1 },
  liveEnabled: false,
} satisfies z.input<typeof views.quotaUsageSchema>;

export const EXAMPLE_STRATEGY_OVERVIEW_ITEM = {
  script: {
    id: "3c9d1e2f-4a5b-4c6d-8e7f-0a1b2c3d4e5f",
    name: "Trend",
    description: "description-1",
    createdAt: 1790000000000,
  },
  versionCount: 1,
  latestVersion: {
    number: 1,
    id: "3c9d1e2f-4a5b-4c6d-8e7f-0a1b2c3d4e5f",
    params: [],
    scriptId: "1b2c3d4e-5f60-4718-9a0b-1c2d3e4f5a6b",
    createdAt: 1790000000000,
    dslVersion: 1,
    origin: { kind: "official_template", templateId: "templateId-1" },
    provenance: { kind: "bot", botId: "bot-1", threadId: "thread-1" },
  },
  deployments: [],
  liveDeployments: [],
} satisfies z.input<typeof views.strategyOverviewItemSchema>;

export const EXAMPLE_STRATEGY_LIST = {
  scripts: [],
  summary: {
    activeDeployments: 1,
    pausedDeployments: 1,
    live: { deployments: 1, capital: "0", equity: "0", netPnl: "0", returnPct: "0", todayPnl: "0" },
    paper: {
      deployments: 1,
      capital: "0",
      equity: "0",
      netPnl: "0",
      returnPct: "0",
      todayPnl: "0",
    },
  },
} satisfies z.input<typeof views.strategyListSchema>;

export const EXAMPLE_BOT_STRATEGY = {
  script: {
    id: "3c9d1e2f-4a5b-4c6d-8e7f-0a1b2c3d4e5f",
    name: "Trend",
    description: "description-1",
    createdAt: 1790000000000,
  },
  threadId: "thread-1",
  activeDeployments: 1,
  liveDeployments: 1,
} satisfies z.input<typeof views.botStrategySchema>;

export const EXAMPLE_STRATEGY_DETAIL = {
  bot: { botId: "bot-1", threadId: "thread-1" },
  script: {
    id: "3c9d1e2f-4a5b-4c6d-8e7f-0a1b2c3d4e5f",
    name: "Trend",
    description: "description-1",
    createdAt: 1790000000000,
  },
  versions: [],
  runConfigs: [],
  performance: {
    live: {
      curve: [],
      deployments: 1,
      capital: "0",
      equity: "0",
      netPnl: "0",
      returnPct: "0",
      todayPnl: "0",
    },
    paper: {
      curve: [],
      deployments: 1,
      capital: "0",
      equity: "0",
      netPnl: "0",
      returnPct: "0",
      todayPnl: "0",
    },
  },
  deploymentRuns: [],
  stoppedDeployments: 1790000000000,
} satisfies z.input<typeof views.strategyDetailSchema>;

export const EXAMPLE_CUSTOM_OBSERVATION_LIST_ITEM = {
  reads: [],
  usedBy: [],
  id: "3c9d1e2f-4a5b-4c6d-8e7f-0a1b2c3d4e5f",
  output: "number",
  revision: 1,
  inputs: [],
  name: "Trend",
  description: "description-1",
  createdAt: 1790000000000,
  provenance: { kind: "bot", botId: "bot-1", threadId: "thread-1" },
  updatedAt: 1790000000000,
} satisfies z.input<typeof views.customObservationListItemSchema>;

export const EXAMPLE_CUSTOM_OBSERVATION_DETAIL = {
  reads: [],
  usedBy: [],
  latestRevision: 1,
  id: "3c9d1e2f-4a5b-4c6d-8e7f-0a1b2c3d4e5f",
  revision: 1,
  createdAt: 1790000000000,
  updatedAt: 1790000000000,
  provenance: { kind: "bot", botId: "bot-1", threadId: "thread-1" },
  name: "Trend",
  description: "description-1",
  output: "number",
  inputs: [],
  code: "code-1",
} satisfies z.input<typeof views.customObservationDetailSchema>;

export const EXAMPLE_OBSERVATION_UPDATE = {
  observationId: "4d5e6f70-8192-4a3b-9c4d-5e6f708192a3",
  name: "Trend",
  fromRevision: 1790000000000,
  toRevision: 1790000000000,
} satisfies z.input<typeof views.observationUpdateSchema>;
