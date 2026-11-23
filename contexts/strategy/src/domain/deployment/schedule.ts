import { TIMEFRAME_MS, type Timeframe } from "../value-objects/timeframe";

// 模拟部署的调度（spec §5「每个 DO 同时只有一个 alarm，取名下所有部署里最近的下一个收盘时间」，SIGLA-1877）。

/** 收盘后多久去归档里取这根：采集在收盘后 5 秒抓，有活跃部署的币排在每轮最前面（SIGLA-1871），再留点余量。 */
export const CLOSE_GRACE_MS = 10_000;

/** 归档还没收录这根（或这根时段内的资金费）：多久再看一次。 */
export const ARCHIVE_RETRY_MS = 30_000;

/** 启动允许的归档收盘延迟，也是运行中首次缺根的等待阈值（SIG-220）。 */
const ARCHIVE_LAG_LIMIT_BARS = 2;
const MIN_ARCHIVE_LAG_MS = 5 * 60_000;

export function oldestFreshClose(now: number, interval: Timeframe): number {
  return now - Math.max(MIN_ARCHIVE_LAG_MS, ARCHIVE_LAG_LIMIT_BARS * TIMEFRAME_MS[interval]);
}

export function isArchiveCloseStale(closedAt: number, now: number, interval: Timeframe): boolean {
  return closedAt < oldestFreshClose(now, interval);
}

/**
 * 资金费最多等到收盘后多久：整点资金费比 K 线晚几分钟进归档。过了还没有就不等——缺的整点不收付，和回测里缺数据同一口径
 * （之后再回测同一段，补进来的资金费会让结果和部署上的不同）。
 */
export const FUNDING_WAIT_MS = 30 * 60_000;

/**
 * 推进时下一根接不上（SIG-206：1m / 5m 的近期 1m 断档、staging 拉取窗口没盖到）最多等多久：缺的分钟里最晚那一分钟收盘满这么久
 * 还没补上，就按缺失处理——记一条 `bars_missing`、跨过去接着推进，不无限卡住；没满就等（不悄悄跳根）。
 */
export const MISSING_BARS_GRACE_MS = 15 * 60_000;

/** 开盘早于 `availableFrom` 的缺失根是否已经等够（`availableFrom` = 缺口之后第一根有数据的开盘时刻）。 */
export function missingBarsSettled(availableFrom: number, now: number): boolean {
  return availableFrom + MISSING_BARS_GRACE_MS <= now;
}

/** 推进到 `cursor` 那根之后，下一根收盘后该来取的时刻。 */
export function nextRunAfter(cursor: number, interval: Timeframe): number {
  return cursor + 2 * TIMEFRAME_MS[interval] + CLOSE_GRACE_MS;
}

/** 停止时取价最多用多久以前收盘的 15m：再旧（采集落后）就不平仓，停止失败，免得按陈旧价格结算。 */
export const STOP_PRICE_MAX_AGE_MS = 60 * 60_000;

/** 这根怎么推进：收盘不晚于启动时刻的只预热（启动时归档落后、后来补上的那几根），之后的交易。 */
export function barMode(
  barTime: number,
  interval: Timeframe,
  startedAt: number,
): "trade" | "warmup" {
  return barTime + TIMEFRAME_MS[interval] <= startedAt ? "warmup" : "trade";
}

/** 这根 K 线时段里最后一个要结资金费的整点（开盘那个整点 + 盘中整点，同引擎的口径）；没有 → null。 */
function lastFundingHour(barTime: number, interval: Timeframe): number | null {
  const hour = TIMEFRAME_MS["1h"];
  const close = barTime + TIMEFRAME_MS[interval];
  const last = close - 1 - ((close - 1) % hour);
  return last >= barTime ? last : null;
}

/**
 * 这根要不要先等资金费：交易的根、时段里最后一个整点的资金费还没收录（`fundingThrough` = 归档资金费收录到的时刻，开区间），
 * 且还没过收盘后 FUNDING_WAIT_MS。预热的根不结资金费，不等。
 */
export function awaitsFunding(bar: {
  readonly time: number;
  readonly interval: Timeframe;
  readonly mode: "trade" | "warmup";
  readonly fundingThrough: number | null;
  readonly now: number;
}): boolean {
  if (bar.mode === "warmup") return false;
  const hour = lastFundingHour(bar.time, bar.interval);
  if (hour === null || (bar.fundingThrough !== null && bar.fundingThrough > hour)) return false;
  return bar.now < bar.time + TIMEFRAME_MS[bar.interval] + FUNDING_WAIT_MS;
}

/** 实盘分钟对账的间隔（spec §11.5）。 */
const LIVE_SYNC_INTERVAL_MS = 60_000;

/** 下一次实盘分钟对账的时刻：下一个整分钟后 5 秒，给 HL 状态落定留余量（SIGLA-2045）。 */
export function nextLiveSyncAt(now: number): number {
  return now - (now % LIVE_SYNC_INTERVAL_MS) + LIVE_SYNC_INTERVAL_MS + 5_000;
}

/** 停止后补对账（SIGLA-2322）：停止满这么久那一次还没对上 HL 实收就放弃。产品取值（2026-11-11 大佬确认）。 */
const LIVE_AFTER_STOP_RETRY_MS = 5 * 60_000;
/** 停止多久以内的部署还要看：比放弃线多留余量，被节流跳过、晚醒的那一次照样补一次并记下放弃。 */
const LIVE_AFTER_STOP_LOOKBACK_MS = 10 * 60_000;

/** 停止后补对账在 `at` 这一刻该不该做：从停止后的下一次分钟对账起，到停止后回看范围（含）为止。 */
export function liveAfterStopDue(stoppedAt: number, at: number): boolean {
  return at >= nextLiveSyncAt(stoppedAt) && at - stoppedAt <= LIVE_AFTER_STOP_LOOKBACK_MS;
}

/** 停止后补对账在 `at` 这一次还没对上就放弃：停止已满放弃线。 */
export function liveAfterStopExpired(stoppedAt: number, at: number): boolean {
  return at - stoppedAt >= LIVE_AFTER_STOP_RETRY_MS;
}

/** 回看范围起点：停止时刻不早于它的部署才可能还要补对账。 */
export function liveAfterStopSince(at: number): number {
  return at - LIVE_AFTER_STOP_LOOKBACK_MS;
}
