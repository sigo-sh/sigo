import { describe, expect, it } from "vitest";

import { truncateToolOutput } from "@sigla/agent-harness";
import type { StrategyBacktestCard } from "@sigla/agent-tooling";
import type { RpcContract } from "@sigla/contract-kit";

import type { StrategyRpcContractDescriptor } from "../../contract";
import type {
  BacktestRecord,
  CustomObservationDetail,
  CustomObservationListItem,
  ScriptBacktestResult,
  StructuredStrategyDefinition,
} from "../../server";
import { strategyRpcClientOf } from "../../testing";
import { StrategyToolService } from "./StrategyToolService";

// strategy tool 的用例（SIGLA-1876，ADR-0231）：入参校验 → 换成 `StrategyRpc` 请求 → 结果换成给模型的输出（+ 回测卡）；
// strategy Worker 用假的 RPC 契约顶替（真入口由 apps/strategy 的 strategyRpc.integration.test.ts 覆盖）。

const OWNER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SCRIPT_ID = "22222222-2222-4222-8222-222222222222";
const VERSION_ID = "44444444-4444-4444-8444-444444444444";
const BACKTEST_ID = "11111111-1111-4111-8111-111111111111";
const RUN_CONFIG_ID = "55555555-5555-4555-8555-555555555555";
const JAN = Date.UTC(2025, 0, 1);
const APR = Date.UTC(2025, 3, 1);
const NOW = Date.UTC(2026, 10, 4, 12);

const SCRIPT = { id: SCRIPT_ID, name: "BTC RSI dip", description: "", createdAt: JAN };
const VERSION_SUMMARY = {
  id: VERSION_ID,
  scriptId: SCRIPT_ID,
  number: 3,
  createdAt: JAN,
  dslVersion: 2,
  origin: { kind: "user" as const },
  params: [{ kind: "int" as const, title: "RSI length", defval: 14 }],
  provenance: null,
};
const CONFIG = {
  coin: "BTC",
  interval: "4h" as const,
  leverage: 2,
  initialCapital: "10000",
  params: {},
  costs: { slippageBps: 5, hlFeeRate: "0.00045" },
};

const STATS = {
  tradeCount: 18,
  winningTrades: 10,
  losingTrades: 8,
  winRatePct: "55.5556",
  payoffRatio: "1.2000",
  profitFactor: "1.5000",
  netPnl: "1240",
};
const SUMMARY = {
  ...STATS,
  initialCapital: "10000",
  finalEquity: "11240",
  totalReturnPct: "12.4000",
  maxDrawdownPct: "8.2000",
  annualizedReturnPct: "60.1000",
  sharpeRatio: "1.8000",
  sortinoRatio: "2.4000",
  calmarRatio: "7.3293",
  long: STATS,
  short: { ...STATS, tradeCount: 0, winningTrades: 0, losingTrades: 0, winRatePct: null },
  buyAndHold: { finalEquity: "10910", returnPct: "9.1000" },
  fees: { hl: "30", builder: "12", total: "42" },
  funding: "-3.5",
  liquidations: 0,
};

function record(outcome: BacktestRecord["outcome"]): BacktestRecord {
  return {
    id: BACKTEST_ID,
    versionId: VERSION_ID,
    runConfigId: RUN_CONFIG_ID,
    config: CONFIG,
    requestedRange: { from: JAN, to: APR },
    range: { from: JAN, to: APR },
    truncated: false,
    dataRevision: 7,
    engineVersion: "2026.11.3.1",
    createdAt: NOW,
    outcome,
  };
}

const COMPLETED_OUTCOME = {
  status: "completed",
  result: {
    engineVersion: "2026.11.3.1",
    dslVersion: 2,
    coin: "BTC",
    interval: "4h",
    period: { from: JAN, to: APR, bars: 540 },
    params: VERSION_SUMMARY.params,
    paramValues: { "RSI length": 14 },
    summary: SUMMARY,
    openPosition: null,
  },
} satisfies BacktestRecord["outcome"];
const COMPLETED_RECORD = record(COMPLETED_OUTCOME);

const COMPLETED: ScriptBacktestResult = {
  ok: true,
  reused: false,
  script: SCRIPT,
  version: VERSION_SUMMARY,
  backtest: COMPLETED_RECORD,
  equity: [
    { time: JAN, equity: "10000", buyAndHold: "10000" },
    { time: APR, equity: "11240", buyAndHold: "10910" },
  ],
};

const FAILED: ScriptBacktestResult = {
  ...COMPLETED,
  backtest: record({
    status: "failed",
    error: {
      code: "runtime_error",
      message: "boom",
      barTime: JAN,
      location: { line: 4, column: 7 },
    },
  }),
  equity: [],
};

// 观察点库（SIG-202）
const OBSERVATION_ID = "77777777-7777-4777-8777-777777777777";
const OBSERVATION_ITEM: CustomObservationListItem = {
  id: OBSERVATION_ID,
  revision: 2,
  name: "Volume surge",
  description: "True when volume is above twice its average.",
  output: "boolean",
  inputs: [{ name: "length", label: "Average length", kind: "number" }],
  createdAt: JAN,
  updatedAt: APR,
  provenance: { kind: "bot", botId: "b1", threadId: "bot-b1" },
  reads: ["volume"],
  usedBy: [
    {
      scriptId: SCRIPT_ID,
      scriptName: "BTC RSI dip",
      versionId: VERSION_ID,
      versionNumber: 3,
      revision: 1,
      behind: true,
      latestVersion: true,
      deployments: [
        { deploymentId: "88888888-8888-4888-8888-888888888888", mode: "paper", status: "running" },
      ],
    },
  ],
};
const OBSERVATION_CODE =
  "const average = ta.sma(volume, inputs.length);\nreturn volume.at(0) > average * 2;";
const OBSERVATION_DETAIL: CustomObservationDetail = {
  ...OBSERVATION_ITEM,
  code: OBSERVATION_CODE,
  latestRevision: 2,
};
const OBSERVATION_VIEW = {
  observationId: OBSERVATION_ID,
  revision: 2,
  name: "Volume surge",
  description: "True when volume is above twice its average.",
  output: "boolean",
  inputs: [{ name: "length", label: "Average length", kind: "number" }],
  reads: ["volume"],
  updatedAt: "2025-04-01T00:00:00.000Z",
  usedBy: [
    {
      strategyId: SCRIPT_ID,
      strategyName: "BTC RSI dip",
      versionId: VERSION_ID,
      versionNumber: 3,
      revision: 1,
      behind: true,
      latestVersion: true,
      deployments: [
        { deploymentId: "88888888-8888-4888-8888-888888888888", mode: "paper", status: "running" },
      ],
    },
  ],
};

const notUsed = () => Promise.reject(new Error("not used here"));

/** 假的 strategy Worker：按方法给出预设结果，记下收到的调用。 */
function fakeStrategy(overrides: Partial<RpcContract<StrategyRpcContractDescriptor>> = {}) {
  const calls: { method: string; ownerId?: string; request?: unknown }[] = [];
  const impl: RpcContract<StrategyRpcContractDescriptor> = {
    guide: async () => {
      calls.push({ method: "guide" });
      return { dslVersion: 2, text: "# guide" };
    },
    listStrategies: async ({ ownerId }) => {
      calls.push({ method: "listStrategies", ownerId });
      return [];
    },
    getStrategy: async ({ ownerId, request }) => {
      calls.push({ method: "getStrategy", ownerId, request });
      return { ok: false, error: "script_not_found" };
    },
    saveStrategyVersion: async ({ ownerId, request }) => {
      calls.push({ method: "saveStrategyVersion", ownerId, request });
      return {
        ok: true,
        script: SCRIPT,
        version: { ...VERSION_SUMMARY, source: "src", compiled: "js" },
      };
    },
    runStrategyBacktest: async ({ ownerId, request }) => {
      calls.push({ method: "runStrategyBacktest", ownerId, request });
      return COMPLETED;
    },
    listCustomObservations: async ({ ownerId }) => {
      calls.push({ method: "listCustomObservations", ownerId });
      return [OBSERVATION_ITEM];
    },
    getCustomObservation: async ({ ownerId, request }) => {
      calls.push({ method: "getCustomObservation", ownerId, request });
      return { ok: true, observation: OBSERVATION_DETAIL };
    },
    saveCustomObservation: async ({ ownerId, request }) => {
      calls.push({ method: "saveCustomObservation", ownerId, request });
      return { ok: true, observation: OBSERVATION_DETAIL };
    },
    updateStrategyObservations: notUsed,
    // 模拟部署管理（SIGLA-1880）另见 StrategyDeploymentTools.test.ts，这里用不到。
    checkPaperDeployment: notUsed,
    getPaperDeployment: notUsed,
    startPaperDeployment: notUsed,
    pausePaperDeployment: notUsed,
    stopPaperDeployment: notUsed,
    switchDeploymentVersion: notUsed,
    // 实盘部署管理（SIGLA-2056）另见 StrategyLiveDeploymentTools.test.ts
    checkLiveDeployment: notUsed,
    getLiveDeployment: notUsed,
    startLiveDeployment: notUsed,
    pauseLiveDeployment: notUsed,
    stopLiveDeployment: notUsed,
    killSwitchEngaged: notUsed,
    ...overrides,
  };
  const client = strategyRpcClientOf(impl);
  const unreachable: { tool: string; error: unknown }[] = [];
  return {
    calls,
    unreachable,
    service: new StrategyToolService({
      strategy: () => client,
      onUnreachable: (tool, error) => unreachable.push({ tool, error }),
    }),
  };
}

/** 对话里的调用：哪个 Bot、哪段对话（SIGLA-2188，对话 = Bot 的 Think 会话名）。 */
const BOT = { botId: "b1", threadId: "bot-b1" };

const run = (
  service: StrategyToolService,
  name: Parameters<StrategyToolService["run"]>[0],
  input: unknown,
  bot: { readonly botId: string; readonly threadId: string | null } = BOT,
) => service.run(name, input, { ownerId: OWNER, bot });

describe("get_strategy_guide / list_strategies / get_strategy", () => {
  it("指南：照抄 strategy Worker 的文本与 DSL 版本", async () => {
    const { service } = fakeStrategy();
    expect(await run(service, "get_strategy_guide", {})).toEqual({
      output: { dslVersion: 2, guide: "# guide" },
      errorCode: null,
    });
  });

  it("列表：策略 id / 名字 / 版本数 / 最新版本 / 活跃部署，时刻给 ISO", async () => {
    const listed: string[] = [];
    const { service } = fakeStrategy({
      listStrategies: async ({ ownerId }) => {
        listed.push(ownerId);
        return [
          {
            script: SCRIPT,
            versionCount: 3,
            latestVersion: VERSION_SUMMARY,
            deployments: [
              {
                id: "66666666-6666-4666-8666-666666666666",
                versionId: VERSION_ID,
                status: "paused",
                pauseReason: "user",
                startedAt: JAN,
              },
            ],
            liveDeployments: [],
          },
        ];
      },
    });
    const outcome = await run(service, "list_strategies", {});
    expect(outcome).toEqual({
      output: {
        strategies: [
          {
            strategyId: SCRIPT_ID,
            name: "BTC RSI dip",
            description: "",
            versionCount: 3,
            latestVersion: {
              versionId: VERSION_ID,
              number: 3,
              createdAt: "2025-01-01T00:00:00.000Z",
            },
            paperDeployments: [
              {
                deploymentId: "66666666-6666-4666-8666-666666666666",
                versionId: VERSION_ID,
                status: "paused",
                pauseReason: "user",
                startedAt: "2025-01-01T00:00:00.000Z",
              },
            ],
            liveDeployments: [],
          },
        ],
      },
      errorCode: null,
    });
    expect(listed).toEqual([OWNER]);
  });

  it("详情：版本不属于该策略 → version_not_found", async () => {
    const { service } = fakeStrategy({
      getStrategy: async () => ({ ok: false, error: "version_not_found" }),
    });
    const outcome = await run(service, "get_strategy", {
      strategyId: SCRIPT_ID,
      versionId: VERSION_ID,
    });
    expect(outcome.errorCode).toBe("version_not_found");
  });

  it("详情：策略不存在 → strategy_not_found；按 strategyId / versionId 转成 scriptId / versionId", async () => {
    const { service, calls } = fakeStrategy();
    const outcome = await run(service, "get_strategy", {
      strategyId: SCRIPT_ID,
      versionId: VERSION_ID,
    });
    expect(outcome.errorCode).toBe("strategy_not_found");
    expect(outcome.output).toMatchObject({ error: "strategy_not_found" });
    expect(calls).toEqual([
      {
        method: "getStrategy",
        ownerId: OWNER,
        request: { scriptId: SCRIPT_ID, versionId: VERSION_ID },
      },
    ]);
  });

  it("详情：版本源码、运行配置、最近回测（摘要）与部署", async () => {
    const { service } = fakeStrategy({
      getStrategy: async () => ({
        ok: true,
        overview: {
          script: SCRIPT,
          versions: [VERSION_SUMMARY],
          version: { ...VERSION_SUMMARY, source: "const x = 1;" },
          runConfigs: [
            {
              id: RUN_CONFIG_ID,
              scriptId: SCRIPT_ID,
              createdAt: JAN,
              updatedAt: JAN,
              config: CONFIG,
            },
          ],
          recentBacktests: [COMPLETED_RECORD],
          deployments: [],
          liveDeployments: [],
        },
      }),
    });
    const { output, errorCode } = await run(service, "get_strategy", { strategyId: SCRIPT_ID });
    expect(errorCode).toBeNull();
    expect(output).toMatchObject({
      strategy: { strategyId: SCRIPT_ID, name: "BTC RSI dip" },
      versions: [{ versionId: VERSION_ID, number: 3, origin: "user" }],
      version: {
        versionId: VERSION_ID,
        number: 3,
        source: "const x = 1;",
        params: VERSION_SUMMARY.params,
      },
      runConfigs: [{ runConfigId: RUN_CONFIG_ID, config: CONFIG }],
      recentBacktests: [
        {
          backtestId: BACKTEST_ID,
          versionId: VERSION_ID,
          status: "completed",
          coin: "BTC",
          interval: "4h",
          leverage: 2,
          dataRange: { from: "2025-01-01T00:00:00.000Z", to: "2025-04-01T00:00:00.000Z" },
          totalReturnPct: "12.4000",
          maxDrawdownPct: "8.2000",
          winRatePct: "55.5556",
          tradeCount: 18,
          error: null,
        },
      ],
      paperDeployments: [],
      liveDeployments: [],
    });
  });

  it("结构化策略详情给模型读定义，省略生成的 DSL", async () => {
    const close = { kind: "observation", id: "close" } as const;
    const definition: StructuredStrategyDefinition = {
      schemaVersion: 1,
      parameters: [],
      observations: [{ id: "close", kind: "price", field: "close" }],
      rules: {
        entryExit: [
          {
            id: "skip",
            condition: { kind: "compare", op: "eq", left: close, right: close },
            action: { kind: "skip" },
          },
        ],
      },
    };
    const { service } = fakeStrategy({
      getStrategy: async () => ({
        ok: true,
        overview: {
          script: SCRIPT,
          versions: [VERSION_SUMMARY],
          version: { ...VERSION_SUMMARY, definition, source: "const generated = 1;" },
          runConfigs: [],
          recentBacktests: [],
          deployments: [],
          liveDeployments: [],
        },
      }),
    });
    const { output, errorCode } = await run(service, "get_strategy", { strategyId: SCRIPT_ID });
    expect(errorCode).toBeNull();
    expect(output).toMatchObject({ version: { versionId: VERSION_ID, definition } });
    expect(output).not.toHaveProperty("version.source");
  });

  it("钉住的观察点副本不带代码、排在规则之后：3 个约 7.6 KB 的观察点也不被截断", async () => {
    const flag = { kind: "observation", id: "o0" } as const;
    // 数字按 0.6 token / 字估算：三份代码合计约 1.4 万 token，带上代码必被截断
    const code = `return close.at(0) > 0; // ${"9".repeat(7_600)}`;
    const pinned = [0, 1, 2].map((index) => ({
      libraryId: `77777777-7777-4777-8777-77777777777${String(index)}`,
      revision: 1,
      name: `Observation ${String(index)}`,
      description: "True when the close is positive.",
      output: "boolean" as const,
      inputs: [],
      code,
    }));
    const definition: StructuredStrategyDefinition = {
      schemaVersion: 1,
      parameters: [],
      observations: pinned.map(({ libraryId }, index) => ({
        id: `o${String(index)}`,
        kind: "custom",
        libraryId,
        revision: 1,
      })),
      customObservations: pinned,
      rules: {
        entryExit: [
          {
            id: "enter",
            condition: { kind: "true", observation: flag },
            action: { kind: "open", direction: "long", entryId: "long" },
          },
        ],
      },
    };
    const { service } = fakeStrategy({
      getStrategy: async () => ({
        ok: true,
        overview: {
          script: SCRIPT,
          versions: [VERSION_SUMMARY],
          version: { ...VERSION_SUMMARY, definition, source: "const generated = 1;" },
          runConfigs: [],
          recentBacktests: [],
          deployments: [],
          liveDeployments: [],
        },
      }),
    });
    const { output } = await run(service, "get_strategy", { strategyId: SCRIPT_ID });
    expect(truncateToolOutput(output)).toBe(output);
    const shown = (output as { version: { definition: Record<string, unknown> } }).version
      .definition;
    expect(Object.keys(shown)).toEqual([
      "schemaVersion",
      "parameters",
      "observations",
      "rules",
      "customObservations",
    ]);
    expect(shown["rules"]).toEqual(definition.rules);
    expect(shown["customObservations"]).toEqual(pinned.map(({ code: _code, ...pin }) => pin));
    expect(JSON.stringify(output)).not.toContain("9999");
    // 对照：副本带代码时同样的输出会被截断
    expect(truncateToolOutput({ ...shown, customObservations: pinned })).not.toEqual({
      ...shown,
      customObservations: pinned,
    });
  });
});

describe("save_strategy_version", () => {
  it("给名字 = 新建：转成 { name, description, source }，回策略与新版本（不回源码 / 产物）", async () => {
    const { service, calls } = fakeStrategy();
    const outcome = await run(service, "save_strategy_version", {
      name: "BTC RSI dip",
      description: "Buy oversold",
      source: "src",
    });
    expect(calls).toEqual([
      {
        method: "saveStrategyVersion",
        ownerId: OWNER,
        request: { name: "BTC RSI dip", description: "Buy oversold", source: "src", bot: BOT },
      },
    ]);
    expect(outcome).toEqual({
      output: {
        strategy: { strategyId: SCRIPT_ID, name: "BTC RSI dip" },
        version: { versionId: VERSION_ID, number: 3, params: VERSION_SUMMARY.params },
      },
      errorCode: null,
    });
  });

  it("Routine 来源只带 botId，对话不带（SIGLA-2188）", async () => {
    const { service, calls } = fakeStrategy();
    await run(
      service,
      "save_strategy_version",
      { name: "x", source: "src" },
      {
        botId: "b1",
        threadId: null,
      },
    );
    expect(calls).toEqual([
      {
        method: "saveStrategyVersion",
        ownerId: OWNER,
        request: { name: "x", source: "src", bot: { botId: "b1" } },
      },
    ]);
  });

  it("给策略 id = 追加：转成 { scriptId, source }；策略不存在 → strategy_not_found", async () => {
    const { service, calls } = fakeStrategy({
      saveStrategyVersion: async ({ ownerId, request }) => {
        calls.push({ method: "saveStrategyVersion", ownerId, request });
        return { ok: false, error: "script_not_found" };
      },
    });
    const outcome = await run(service, "save_strategy_version", {
      strategyId: SCRIPT_ID,
      source: "src",
    });
    expect(calls[0]?.request).toEqual({ scriptId: SCRIPT_ID, source: "src", bot: BOT });
    expect(outcome.errorCode).toBe("strategy_not_found");
  });

  it("校验不过：invalid_script 带全部问题的行列号（给模型一次改完）", async () => {
    const { service } = fakeStrategy({
      saveStrategyVersion: async () => ({
        ok: false,
        error: "invalid_script",
        issues: [{ line: 1, column: 11, message: "`Date` is not available" }],
      }),
    });
    const outcome = await run(service, "save_strategy_version", { name: "x", source: "src" });
    expect(outcome.errorCode).toBe("invalid_script");
    expect(outcome.output).toMatchObject({
      error: "invalid_script",
      issues: [{ line: 1, column: 11, message: "`Date` is not available" }],
    });
  });

  it("结构化定义原样发给策略 RPC，回传规则 ID 与路径", async () => {
    const definition = {
      schemaVersion: 1,
      parameters: [],
      observations: [],
      rules: { entryExit: [] },
    };
    const issues = [
      {
        code: "unknown_observation",
        path: ["rules", "entryExit", 0, "condition", "left", "id"],
        ruleId: "entry",
        message: "Unknown observation",
      },
    ];
    const { service, calls } = fakeStrategy({
      saveStrategyVersion: async ({ ownerId, request }) => {
        calls.push({ method: "saveStrategyVersion", ownerId, request });
        return { ok: false, error: "invalid_definition", issues };
      },
    });
    const outcome = await run(service, "save_strategy_version", {
      strategyId: SCRIPT_ID,
      definition,
    });
    expect(calls[0]?.request).toEqual({ scriptId: SCRIPT_ID, bot: BOT, definition });
    expect(outcome).toMatchObject({
      errorCode: "invalid_definition",
      output: { error: "invalid_definition", issues },
    });
    const both = await run(service, "save_strategy_version", {
      strategyId: SCRIPT_ID,
      definition,
      source: "src",
    });
    expect(both.errorCode).toBe("invalid_input");
    expect(calls).toHaveLength(1);
  });

  it("入参不合契约（策略 id 与名字都没给）：invalid_input，不调 strategy Worker", async () => {
    const { service, calls } = fakeStrategy();
    const outcome = await run(service, "save_strategy_version", { source: "src" });
    expect(outcome.errorCode).toBe("invalid_input");
    expect(calls).toEqual([]);
  });
});

describe("run_backtest", () => {
  const CARD: StrategyBacktestCard = {
    kind: "strategy.backtest",
    backtestId: BACKTEST_ID,
    strategyId: SCRIPT_ID,
    strategyName: "BTC RSI dip",
    versionNumber: 3,
    coin: "BTC",
    interval: "4h",
    leverage: 2,
    from: "2025-01-01T00:00:00.000Z",
    to: "2025-04-01T00:00:00.000Z",
    truncated: false,
    status: "completed",
    totalReturnPct: "12.4000",
    maxDrawdownPct: "8.2000",
    winRatePct: "55.5556",
    tradeCount: 18,
    buyAndHoldReturnPct: "9.1000",
    liquidations: 0,
    equity: ["10000", "11240"],
    error: null,
  };

  it("将引用行情的起始时间转 UTC ISO 后给模型，保留尚无数据的 null", async () => {
    const { service } = fakeStrategy({
      runStrategyBacktest: async () => ({
        ...COMPLETED,
        backtest: record({
          ...COMPLETED_OUTCOME,
          result: {
            ...COMPLETED_OUTCOME.result,
            marketObservationCoverage: [
              { coin: "BTC", source: "assetCtx", startedAt: Date.UTC(2026, 10, 20, 6, 7) },
              { coin: "ETH", source: "predictedFunding", startedAt: null },
            ],
          },
        }),
      }),
    });
    const outcome = await run(service, "run_backtest", { versionId: VERSION_ID, config: CONFIG });
    expect(outcome.output).toMatchObject({
      backtest: {
        marketObservationCoverage: [
          { coin: "BTC", source: "assetCtx", startedAt: "2026-11-20T06:07:00.000Z" },
          { coin: "ETH", source: "predictedFunding", startedAt: null },
        ],
      },
      cards: [CARD],
    });
  });

  it("把两段指标与两条提示照抄给模型和线程卡（SIG-198）", async () => {
    const comparison = {
      splitAt: Date.UTC(2025, 2, 5),
      inSample: {
        totalReturnPct: "13.4000",
        maxDrawdownPct: "5.0000",
        winRatePct: "70.0000",
        payoffRatio: "1.3000",
        tradeCount: 10,
      },
      outOfSample: {
        totalReturnPct: "-0.8818",
        maxDrawdownPct: "8.2000",
        winRatePct: "37.5000",
        payoffRatio: "0.8000",
        tradeCount: 8,
      },
      parameterCount: 4,
      warnings: { outOfSampleDegradation: true, tooManyParameters: true },
    };
    const { service } = fakeStrategy({
      runStrategyBacktest: async () => ({
        ...COMPLETED,
        backtest: record({
          ...COMPLETED_OUTCOME,
          result: { ...COMPLETED_OUTCOME.result, sampleComparison: comparison },
        }),
      }),
    });
    const outcome = await run(service, "run_backtest", {
      versionId: VERSION_ID,
      config: CONFIG,
    });
    const sampleComparison = { ...comparison, splitAt: "2025-03-05T00:00:00.000Z" };
    expect(outcome.output).toMatchObject({
      backtest: { sampleComparison },
      cards: [{ ...CARD, sampleComparison }],
    });
  });

  it("没给区间 = 最近一年；回报告摘要 + 回测卡", async () => {
    const { service, calls } = fakeStrategy();
    const outcome = await run(service, "run_backtest", {
      versionId: VERSION_ID,
      config: { coin: "BTC", interval: "4h", leverage: 2 },
    });
    expect(calls[0]?.request).toEqual({
      versionId: VERSION_ID,
      config: CONFIG,
      lookback: { amount: 1, unit: "years" },
    });
    expect(outcome.errorCode).toBeNull();
    expect(outcome.output).toMatchObject({
      backtest: {
        backtestId: BACKTEST_ID,
        reused: false,
        status: "completed",
        strategyId: SCRIPT_ID,
        strategyName: "BTC RSI dip",
        versionId: VERSION_ID,
        versionNumber: 3,
        dataRange: { from: "2025-01-01T00:00:00.000Z", to: "2025-04-01T00:00:00.000Z", bars: 540 },
        truncated: false,
        summary: SUMMARY,
        error: null,
      },
      cards: [CARD],
    });
  });

  it("绝对区间：ISO → ms 转给 strategy Worker", async () => {
    const { service, calls } = fakeStrategy();
    await run(service, "run_backtest", {
      versionId: VERSION_ID,
      config: { coin: "BTC", interval: "4h", leverage: 2 },
      from: "2025-01-01T00:00:00Z",
      to: "2025-04-01T00:00:00Z",
    });
    expect(calls[0]?.request).toMatchObject({ from: JAN, to: APR });
  });

  it("脚本跑出错：回测照样有卡（failed + 行列号），输出带出错的 K 线时刻与原因", async () => {
    const { service } = fakeStrategy({ runStrategyBacktest: async () => FAILED });
    const outcome = await run(service, "run_backtest", {
      versionId: VERSION_ID,
      config: { coin: "BTC", interval: "4h", leverage: 2 },
    });
    expect(outcome.errorCode).toBeNull();
    expect(outcome.output).toMatchObject({
      backtest: {
        status: "failed",
        summary: null,
        error: {
          code: "runtime_error",
          message: "boom",
          bar: "2025-01-01T00:00:00.000Z",
          line: 4,
          column: 7,
        },
      },
      cards: [
        {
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
        },
      ],
    });
  });

  it("配额用完 → backtest_quota_exceeded 带重置时刻；版本不存在 / 市场不认识各有错误码", async () => {
    const resetsAt = Date.UTC(2026, 10, 5);
    for (const [result, code] of [
      [{ ok: false, error: "quota_exceeded", resetsAt }, "backtest_quota_exceeded"],
      [{ ok: false, error: "version_not_found" }, "version_not_found"],
      [{ ok: false, error: "unknown_market" }, "unknown_market"],
      [{ ok: false, error: "invalid_request", message: "config.coin: bad" }, "invalid_input"],
    ] as const) {
      const { service } = fakeStrategy({ runStrategyBacktest: async () => result });
      const outcome = await run(service, "run_backtest", {
        versionId: VERSION_ID,
        config: { coin: "BTC", interval: "4h", leverage: 2 },
      });
      expect(outcome.errorCode).toBe(code);
    }
    const { service } = fakeStrategy({
      runStrategyBacktest: async () => ({ ok: false, error: "quota_exceeded", resetsAt }),
    });
    const outcome = await run(service, "run_backtest", {
      versionId: VERSION_ID,
      config: { coin: "BTC", interval: "4h", leverage: 2 },
    });
    expect(outcome.output).toMatchObject({ resetsAt: "2026-11-05T00:00:00.000Z" });
  });

  it("strategy Worker 不可达（service binding 抛错）→ strategy_unavailable，不抛给 harness，上报给壳记日志", async () => {
    const { service, unreachable } = fakeStrategy({
      runStrategyBacktest: async () => {
        throw new Error("binding unavailable");
      },
    });
    const outcome = await run(service, "run_backtest", {
      versionId: VERSION_ID,
      config: { coin: "BTC", interval: "4h", leverage: 2 },
    });
    expect(outcome).toEqual({
      output: expect.objectContaining({ error: "strategy_unavailable" }),
      errorCode: "strategy_unavailable",
    });
    expect(unreachable).toEqual([{ tool: "run_backtest", error: expect.any(Error) }]);
  });

  it("strategy Worker 回了本侧解不了的形状（如没登记的周期）：是本侧 bug，照常抛，不报成服务不可用", async () => {
    const { service, unreachable } = fakeStrategy({
      runStrategyBacktest: async () => ({
        ...COMPLETED,
        backtest: { ...COMPLETED_RECORD, config: { ...CONFIG, interval: "2h" as "4h" } },
      }),
    });
    await expect(
      run(service, "run_backtest", {
        versionId: VERSION_ID,
        config: { coin: "BTC", interval: "4h", leverage: 2 },
      }),
    ).rejects.toThrow();
    expect(unreachable).toEqual([]);
  });
});

describe("观察点库（SIG-202）", () => {
  it("列表：换名字（observationId / strategyId）、时刻给 ISO、不带代码", async () => {
    const { service, calls } = fakeStrategy();
    expect(await run(service, "list_custom_observations", {})).toEqual({
      output: { observations: [OBSERVATION_VIEW] },
      errorCode: null,
    });
    expect(calls).toEqual([{ method: "listCustomObservations", ownerId: OWNER }]);
  });

  it("详情带代码；找不到回 observation_not_found", async () => {
    const { service, calls } = fakeStrategy();
    expect(
      await run(service, "get_custom_observation", { observationId: OBSERVATION_ID, revision: 2 }),
    ).toEqual({
      output: { observation: { ...OBSERVATION_VIEW, latestRevision: 2, code: OBSERVATION_CODE } },
      errorCode: null,
    });
    expect(calls.at(-1)).toEqual({
      method: "getCustomObservation",
      ownerId: OWNER,
      request: { observationId: OBSERVATION_ID, revision: 2 },
    });

    const missing = fakeStrategy({
      getCustomObservation: async () => ({ ok: false, error: "observation_not_found" }),
    });
    expect(
      await run(missing.service, "get_custom_observation", { observationId: OBSERVATION_ID }),
    ).toMatchObject({ errorCode: "observation_not_found" });
  });

  it("保存：带上出处，输入缺省为空；代码不过校验回全部问题", async () => {
    const { service, calls } = fakeStrategy();
    const content = {
      name: "Volume surge",
      description: "True when volume is above twice its average.",
      output: "boolean",
      code: OBSERVATION_CODE,
    };
    expect(await run(service, "save_custom_observation", content)).toEqual({
      output: { observation: { ...OBSERVATION_VIEW, latestRevision: 2 } },
      errorCode: null,
    });
    expect(calls.at(-1)).toEqual({
      method: "saveCustomObservation",
      ownerId: OWNER,
      request: { ...content, inputs: [], bot: BOT },
    });

    const issues = [
      {
        code: "invalid_code",
        path: ["code"],
        line: 1,
        column: 7,
        message: "`Date` is not available",
      },
    ];
    const invalid = fakeStrategy({
      saveCustomObservation: async () => ({ ok: false, error: "invalid_observation", issues }),
    });
    expect(
      await run(invalid.service, "save_custom_observation", {
        ...content,
        observationId: OBSERVATION_ID,
        baseRevision: 2,
      }),
    ).toEqual({
      output: expect.objectContaining({ error: "invalid_observation", issues }),
      errorCode: "invalid_observation",
    });
    expect(
      await run(service, "save_custom_observation", { ...content, output: "text" }),
    ).toMatchObject({ errorCode: "invalid_input" });
    // 修改要带读到的修订号（乐观锁）
    expect(
      await run(service, "save_custom_observation", { ...content, observationId: OBSERVATION_ID }),
    ).toMatchObject({ errorCode: "invalid_input" });
  });

  it("保存时库里已有更新的修订：回冲突与最新修订号，提示先读再改", async () => {
    const { service } = fakeStrategy({
      saveCustomObservation: async () => ({
        ok: false,
        error: "revision_conflict",
        latestRevision: 3,
      }),
    });
    expect(
      await run(service, "save_custom_observation", {
        name: "Volume surge",
        description: "True when volume is above twice its average.",
        output: "boolean",
        code: OBSERVATION_CODE,
        observationId: OBSERVATION_ID,
        baseRevision: 2,
      }),
    ).toEqual({
      output: expect.objectContaining({
        error: "observation_revision_conflict",
        latestRevision: 3,
        message: expect.stringContaining("get_custom_observation"),
      }),
      errorCode: "observation_revision_conflict",
    });
  });
});
