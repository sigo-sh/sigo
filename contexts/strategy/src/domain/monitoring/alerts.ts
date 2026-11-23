import { bucketStart } from "../archive/aggregation";
import { ASSET_CTX_MINUTE_MS } from "../archive/assetCtx";
import { PREDICTED_FUNDING_FAILURE_THRESHOLD } from "../archive/predictedFunding";
import { TIMEFRAME_MS } from "../value-objects/timeframe";

// 策略脚本的告警判定（SIGLA-1886，spec §9）：每小时一轮，纯函数。apps/strategy 查 Analytics Engine 与采集 DO 拼出输入，命中的
// 告警推飞书（和 Bot 同一个群）。
// HL 权重逼近上限不在这里：strategy 往 Bot 同环境的 dataset 写 `hl_request`，由 Bot 的红线 cron 按出口 colo 合并判定
//（ADR-0231 §3），这里再报一遍就重复了。

/** 采集的基础周期：1h / 4h / 1d 都由 15m 聚合（spec §6）。 */
const BASE_STEP = TIMEFRAME_MS["15m"];

/** 某个在采的币的 15m 序列收录到哪（最后一根的开盘时刻）。 */
export interface BaseSeriesProgress {
  readonly coin: string;
  readonly last: number;
}

export interface CollectionLag {
  /** 落后超过 1 根的币数。 */
  readonly laggingCoins: number;
  /** 最多落后几根（含没超过 1 根的）。 */
  readonly maxLagBars: number;
  /** 现在离最旧那个币收录到的最后一根收盘多久（毫秒；健康时只差刚收盘、还没收的那一根）。没有在采的币为 0。 */
  readonly maxLagMs: number;
}

/**
 * 15m 采集落后几根：以 `now` 时最近一根已收盘的 15m 为准。刚收盘的那根还没收录只差 1 根，属于采集正在跑，不算落后
 *（spec §9「落后超过 1 根 K 线」）。时刻都对齐到 15m，相减是整数根。
 */
export function collectionLag(series: readonly BaseSeriesProgress[], now: number): CollectionLag {
  const closedThrough = bucketStart(now, "15m");
  let laggingCoins = 0;
  let maxLagBars = 0;
  let oldestThrough: number | null = null;
  for (const { last } of series) {
    const archivedThrough = last + BASE_STEP;
    const lagBars = Math.max(0, (closedThrough - archivedThrough) / BASE_STEP);
    if (lagBars > 1) laggingCoins += 1;
    maxLagBars = Math.max(maxLagBars, lagBars);
    oldestThrough =
      oldestThrough === null ? archivedThrough : Math.min(oldestThrough, archivedThrough);
  }
  return {
    laggingCoins,
    maxLagBars,
    maxLagMs: oldestThrough === null ? 0 : Math.max(0, now - oldestThrough),
  };
}

/** 采集的健康度（只有采集环境有）：落后情况 + 这一小时记下的对账不一致 + 行情流断开多久。 */
export interface CollectionHealth extends CollectionLag {
  readonly reconcileMismatches: number;
  /**
   * 行情流（SIGLA-2268，15m 走 HL WebSocket）这一小时里最长的一次断开（毫秒，正在断的算到现在）；一直连着为 0。断开期间 15m
   * 回退 REST。
   */
  readonly streamDownMs: number;
  /** 最近一小时事件里记录的最长预测资金费率连续失败次数。 */
  readonly predictedFundingFailures: number;
  /** assetCtx 过去一小时最长的缺采，或已闭合小时等待归档的时间（取较大者）。 */
  readonly assetCtxStalledMs?: number;
}

/** 一段时间里的模拟部署求值（逐根推进）：总次数与没成功的次数（脚本出错 / 被沙箱掐掉 / 沙箱本身失败）。 */
export interface EvaluationTally {
  readonly total: number;
  readonly failed: number;
}

export interface StrategyAlertInput {
  /** 过去一小时，与它之前 24 小时的基线（判「突然升高」）。 */
  readonly evaluations: { readonly lastHour: EvaluationTally; readonly baseline: EvaluationTally };
  /** 今天（UTC）到现在用到的不同沙箱 Worker 数（计费单位）。 */
  readonly sandboxWorkersToday: number;
  /** 不采集的环境（staging）为 null：它读的是 production 的归档，落后与对账归 production 报。 */
  readonly collection: CollectionHealth | null;
}

export interface StrategyAlertConfig {
  /** 过去一小时失败占比达到它才算高。 */
  readonly evaluationFailureRatio: number;
  /** 而且至少是基线占比的这么多倍才算「突然」升高（一直这么高不报）。 */
  readonly evaluationSpikeFactor: number;
  /** 一段时间内求值少于它不判（几次失败撑不起比例）；基线次数不够时只看绝对占比。 */
  readonly evaluationMinCount: number;
  /** 每天的沙箱 Worker 预算（每个不同 Worker 每天计费一次，spec §7）。 */
  readonly sandboxWorkersPerDay: number;
}

/**
 * 缺省阈值：一小时至少 20 次求值、失败 ≥ 20% 且 ≥ 基线的 2 倍；沙箱 Worker 每天 2000 个（约 1000 个活跃部署 × 两档，按
 * Dynamic Workers 每个不同 Worker 每天 $0.002 约 $4 / 天，https://developers.cloudflare.com/dynamic-workers/pricing/）。部署按
 * 环境覆盖预算。
 */
export const DEFAULT_ALERT_CONFIG: StrategyAlertConfig = {
  evaluationFailureRatio: 0.2,
  evaluationSpikeFactor: 2,
  evaluationMinCount: 20,
  sandboxWorkersPerDay: 2000,
};

export type StrategyAlert =
  | {
      readonly kind: "collection_lagging";
      readonly laggingCoins: number;
      readonly maxLagBars: number;
    }
  | {
      readonly kind: "evaluation_failures";
      readonly lastHour: EvaluationTally;
      readonly baseline: EvaluationTally;
    }
  | {
      readonly kind: "sandbox_workers_over_budget";
      readonly count: number;
      readonly budget: number;
    }
  | { readonly kind: "reconcile_mismatch"; readonly count: number }
  /** 行情流这一小时里断开超过一根 15m（SIGLA-2268）：期间 15m 回退 REST，账户读取的余量跟着变小。 */
  | { readonly kind: "stream_down"; readonly downMinutes: number }
  | { readonly kind: "predicted_fundings_failed"; readonly attempts: number }
  | { readonly kind: "asset_ctx_stalled"; readonly stalledMinutes: number };

/** 求值失败率突然升高：够多次、占比够高，且（基线够多次时）是基线占比的若干倍。比例都按交叉相乘比，免得除以 0。 */
function evaluationSpike(
  { lastHour, baseline }: StrategyAlertInput["evaluations"],
  config: StrategyAlertConfig,
): boolean {
  if (lastHour.total < config.evaluationMinCount) return false;
  if (lastHour.failed < lastHour.total * config.evaluationFailureRatio) return false;
  if (baseline.total < config.evaluationMinCount) return true;
  return (
    lastHour.failed * baseline.total >=
    config.evaluationSpikeFactor * baseline.failed * lastHour.total
  );
}

export function evaluateStrategyAlerts(
  input: StrategyAlertInput,
  config: StrategyAlertConfig,
): StrategyAlert[] {
  const { collection, evaluations } = input;
  const lagging: StrategyAlert[] =
    collection !== null && collection.laggingCoins > 0
      ? [
          {
            kind: "collection_lagging",
            laggingCoins: collection.laggingCoins,
            maxLagBars: collection.maxLagBars,
          },
        ]
      : [];
  const failures: StrategyAlert[] = evaluationSpike(evaluations, config)
    ? [
        {
          kind: "evaluation_failures",
          lastHour: evaluations.lastHour,
          baseline: evaluations.baseline,
        },
      ]
    : [];
  const workers: StrategyAlert[] =
    input.sandboxWorkersToday > config.sandboxWorkersPerDay
      ? [
          {
            kind: "sandbox_workers_over_budget",
            count: input.sandboxWorkersToday,
            budget: config.sandboxWorkersPerDay,
          },
        ]
      : [];
  const mismatches: StrategyAlert[] =
    collection !== null && collection.reconcileMismatches > 0
      ? [{ kind: "reconcile_mismatch", count: collection.reconcileMismatches }]
      : [];
  const stream: StrategyAlert[] =
    collection !== null && collection.streamDownMs > BASE_STEP
      ? [
          {
            kind: "stream_down",
            downMinutes: (collection.streamDownMs - (collection.streamDownMs % 60_000)) / 60_000,
          },
        ]
      : [];
  const predictedFunding: StrategyAlert[] =
    collection !== null &&
    collection.predictedFundingFailures >= PREDICTED_FUNDING_FAILURE_THRESHOLD
      ? [{ kind: "predicted_fundings_failed", attempts: collection.predictedFundingFailures }]
      : [];
  const assetCtxStalledMs = collection?.assetCtxStalledMs ?? 0;
  const assetCtx: StrategyAlert[] =
    assetCtxStalledMs > BASE_STEP
      ? [
          {
            kind: "asset_ctx_stalled",
            stalledMinutes:
              (assetCtxStalledMs - (assetCtxStalledMs % ASSET_CTX_MINUTE_MS)) / ASSET_CTX_MINUTE_MS,
          },
        ]
      : [];
  return [
    ...lagging,
    ...failures,
    ...workers,
    ...mismatches,
    ...stream,
    ...predictedFunding,
    ...assetCtx,
  ];
}
