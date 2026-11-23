import type { TimeRange } from "../../domain/archive/coverage";
import type { Timeframe } from "../../domain/value-objects/timeframe";
import { GOLDEN_TEMPLATE_BACKTESTS } from "../../testing";
import { FakeLiveAccountReader, FakeLiveTradingGateway } from "../../testing/fakeLiveTrading";
import { createLivePreflightAccountCache } from "../deployment/live/livePreflight";
import { createDeploymentRunner, deploymentView } from "../deployments";
import {
  afterClose,
  countingSource,
  createDeploymentHarness,
  START,
  WARM_BARS,
} from "./deploymentHarness";

/** 计数脚本前缀：`n` = 启动后第几根交易根（预热根不算）。 */
export const COUNT_PREFIX = `state.n = (typeof state.n === 'number' ? state.n : 0) + 1; const n = state.n - ${WARM_BARS};`;

/** 起一个实盘部署（fake Bot + fake HL 账户），预检所需的回测已备好；返回推进 / 对账的驱动。 */
export async function startLiveHarness(
  source: string,
  startedAt = START,
  options: {
    /** 回撤上限（缺省 30%）。 */
    readonly maxDrawdownPct?: string;
    readonly observationCoin?: string;
  } = {},
) {
  const h = createDeploymentHarness(options);
  h.at(startedAt);
  const gateway = new FakeLiveTradingGateway();
  const accounts = new FakeLiveAccountReader();
  const live = { enabled: true, owner: "owner", network: "testnet" as const, gateway, accounts };
  const deps = { ...h.deps, live };
  const runner = createDeploymentRunner(deps);
  const versionId = h.version(`${COUNT_PREFIX}\n${source}`);
  const config = deps.repository.getRunConfig(h.runConfigId)!.config;
  deps.repository.saveBacktest(
    {
      id: crypto.randomUUID(),
      versionId,
      runConfigId: h.runConfigId,
      config,
      requestedRange: { from: 0, to: 1 },
      range: { from: 0, to: 1 },
      truncated: false,
      dataRevision: 1,
      engineVersion: "test",
      createdAt: START,
      outcome: { status: "completed", result: GOLDEN_TEMPLATE_BACKTESTS["rsi-reversion"].result },
    },
    crypto.randomUUID(),
  );
  const started = await runner.startLive(
    {
      mode: "live",
      versionId,
      runConfigId: h.runConfigId,
      capital: "1000",
      ...(options.maxDrawdownPct === undefined ? {} : { maxDrawdownPct: options.maxDrawdownPct }),
    },
    "mobile",
  );
  if (!started.ok) throw new Error(JSON.stringify(started));
  gateway.requests.length = 0;
  const id = started.deployment.id;
  return {
    ...h,
    deps,
    runner,
    gateway,
    accounts,
    id,
    /** 推到第 k 根交易根收盘之后。 */
    advance: async (k: number, fundingThrough = START) => {
      h.at(afterClose(k));
      h.publish(afterClose(k), fundingThrough);
      return runner.advance();
    },
    snapshot: () => deps.deployments.snapshot(id)!,
    view: () => deploymentView(deps, id)!,
  };
}

/** 实盘启动前的状态（fake Bot + fake HL 账户，没有回测）：`backtest()` 补一条该版本的回测，`request` 是缺省的启动请求。 */
export function liveStartSetup(options: { readonly interval?: Timeframe } = {}) {
  const h = createDeploymentHarness(options);
  const gateway = new FakeLiveTradingGateway();
  const accounts = new FakeLiveAccountReader();
  const live = {
    enabled: true,
    owner: "owner",
    network: "testnet" as const,
    gateway,
    accounts,
    preflightAccounts: createLivePreflightAccountCache(),
  };
  const deps = { ...h.deps, live };
  const runner = createDeploymentRunner(deps);
  const versionId = h.version(countingSource());
  const request = { mode: "live" as const, versionId, runConfigId: h.runConfigId, capital: "1000" };
  const config = deps.repository.getRunConfig(h.runConfigId)!.config;
  function backtest(
    overrides: {
      versionId?: string;
      coin?: string;
      interval?: "1h";
      failed?: boolean;
      /** 实际用到的数据段，缺省 `{ from: 0, to: 1 }`。 */
      range?: TimeRange;
      /** 改写黄金回测摘要里的交易笔数（缺省 6 笔）。 */
      tradeCount?: number;
    } = {},
  ) {
    const golden = GOLDEN_TEMPLATE_BACKTESTS["rsi-reversion"].result;
    deps.repository.saveBacktest(
      {
        id: crypto.randomUUID(),
        versionId: overrides.versionId ?? versionId,
        runConfigId: h.runConfigId,
        config: {
          ...config,
          coin: overrides.coin ?? config.coin,
          interval: overrides.interval ?? config.interval,
        },
        requestedRange: overrides.range ?? { from: 0, to: 1 },
        range: overrides.range ?? { from: 0, to: 1 },
        truncated: false,
        dataRevision: 1,
        engineVersion: "test",
        createdAt: START,
        outcome: overrides.failed
          ? {
              status: "failed",
              error: { code: "runtime_error", message: "failed", barTime: null, location: null },
            }
          : {
              status: "completed",
              result:
                overrides.tradeCount === undefined
                  ? golden
                  : {
                      ...golden,
                      summary: { ...golden.summary, tradeCount: overrides.tradeCount },
                    },
            },
      },
      crypto.randomUUID(),
    );
  }
  return { ...h, deps, runner, gateway, accounts, live, request, backtest };
}

/**
 * 不验保底止损（SIGLA-2270）的用例：回撤上限放到 90%。1 倍杠杆、多仓的小仓位这时算不出保底价（≤ 0），开仓后不多挂一张，
 * 断言精确请求序列的用例不受影响；空仓位的保底价在开仓价之上，照样会挂，用到空仓位的用例要自己算上那一张。
 */
export function startLiveHarnessWithoutSafetyStop(
  source: string,
  startedAt?: number,
  observationCoin?: string,
) {
  return startLiveHarness(source, startedAt, {
    maxDrawdownPct: "90",
    ...(observationCoin === undefined ? {} : { observationCoin }),
  });
}
