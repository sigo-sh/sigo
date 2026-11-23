import { BASE_INTERVAL } from "../../domain/archive/aggregation";
import { collectionLag, type CollectionHealth } from "../../domain/monitoring/alerts";
import type { CollectorStateRepository } from "./ports";

// 采集健康度（SIGLA-1886，spec §9 告警）：每小时的告警检查经采集 DO 调它。只读采集 DO 自己的状态。

/** 往回看多久的事件（与告警检查同一节奏，每小时一轮）。 */
const EVENT_WINDOW_MS = 60 * 60_000;
/** 采集 DO 存下的事件里往回读多少条（一小时内的事件远少于此）。 */
const EVENT_SCAN_LIMIT = 500;

export function collectionHealth(
  state: Pick<CollectorStateRepository, "activeCoins" | "series" | "recentEvents">,
  now: number,
  /** 行情流（SIGLA-2268）：这次断开的起点（连着为 null）与最近一次已结束的断开；不开流的调用方不传。 */
  stream: {
    readonly downSince: number | null;
    readonly lastOutage: { readonly from: number; readonly to: number } | null;
  } | null = null,
): CollectionHealth {
  const progress = state.activeCoins().flatMap((coin) => {
    const cursor = state.series(coin, { kind: "candles", interval: BASE_INTERVAL });
    // 还没抓过（新币刚排上回补）不算落后：回补完成前没有「最近一根」可比。
    return cursor === null ? [] : [{ coin, last: cursor.last }];
  });
  const recent = state
    .recentEvents(EVENT_SCAN_LIMIT)
    .filter((event) => event.at > now - EVENT_WINDOW_MS);
  return {
    ...collectionLag(progress, now),
    reconcileMismatches: recent.filter((event) => event.kind === "reconcile_mismatch").length,
    streamDownMs: streamDownMs(stream, now),
    predictedFundingFailures: recent.reduce((longest, event) => {
      const attempts = event.detail["attempts"];
      return event.kind === "predicted_fundings_failed" && typeof attempts === "number"
        ? Math.max(longest, attempts)
        : longest;
    }, 0),
  };
}

/** 行情流这一小时里最长的断开：正在断的算到现在，一小时内已恢复的那次按它的时长。 */
function streamDownMs(stream: Parameters<typeof collectionHealth>[2], now: number): number {
  if (stream == null) return 0;
  const current = stream.downSince === null ? 0 : Math.max(0, now - stream.downSince);
  const last = stream.lastOutage;
  const recent = last !== null && last.to > now - EVENT_WINDOW_MS ? last.to - last.from : 0;
  return Math.max(current, recent);
}
