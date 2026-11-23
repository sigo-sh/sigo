import { safeBN } from "@sigla/shared-kernel/server";

import type { ArchiveCandle } from "../value-objects/marketData";
import { hlInfoWeight } from "./throttle";

// 模拟部署的盘中检查（spec §5「盘中止损检查」，SIGLA-1878）在采集 DO 一侧的比对规则：止损价、止盈价、强平价是数据——各所有者
// DO 把名下部署在正在走的那根里的触发区间报上来，采集 DO 按币拉 1m（或采样 allMids 合成 1m），集中比对，只唤醒可能触发的
// 部署；成交多少、按什么价由所有者 DO 用引擎算（`domain/engine/intrabar.ts`），这里只是筛子。

export const MINUTE_MS = 60_000;

/** allMids 采样间隔（spec §5：每 5–10 秒一次）。 */
export const MIDS_SAMPLE_MS = 6_000;

/** 每分钟收盘后等几秒再拉 1m，给 HL 留出把最后一笔成交记进 K 线的时间。 */
export const MINUTE_SETTLE_MS = 2_000;

/**
 * 那根收盘之后，监视再留多久还能比对：最后一分钟收盘后几秒才拉得到（按 1m 拉在收盘后 2 秒、allMids 最晚 6 秒），留两分钟
 * 让它也在盘中检查；那根已经推进过的，所有者按游标认出来、答「不是这一根」。
 */
export const LAST_MINUTE_GRACE_MS = 2 * MINUTE_MS;

/**
 * allMids 模式下那根收盘之后还接着采样多久：所有者推进完（最多等资金费 30 分钟）才报下一根的监视，接着采才让下一根从开盘
 * 起就收录完整，否则整根都比不了。
 */
export const KEEP_SAMPLING_MS = 45 * MINUTE_MS;

/** 一个部署在正在走的那根里的盘中监视（所有者 DO 报给采集 DO）。 */
export interface IntrabarWatch {
  readonly deploymentId: string;
  readonly coin: string;
  /** 那根的开盘、收盘时刻：只比对这段里已收盘的 1m。 */
  readonly from: number;
  readonly to: number;
  /** 1m 最低价 ≤ `below` 或最高价 ≥ `above` 就唤醒（十进制字符串）；null = 那一侧没有价位。 */
  readonly below: string | null;
  readonly above: string | null;
  /** 开盘要先成交市价单，之后的价位要看开盘价：这根有一分钟就唤醒一次，由所有者算出区间。 */
  readonly openPending: boolean;
}

/** 某个币的 1m 在采集 DO 里收录完整的一段：`[from, through)` 里已收盘的分钟都在（没成交的分钟可以没有）。 */
export interface MinuteCoverage {
  readonly from: number;
  readonly through: number;
}

export type IntrabarMode = "candles" | "mids";

/** 时刻所在那一分钟的开盘。 */
export function minuteOf(time: number): number {
  return time - (time % MINUTE_MS);
}

/** 按 1m 拉时，下一轮检查的时刻：当前这一分钟收盘后几秒。 */
export function nextMinuteCheckAt(now: number): number {
  return minuteOf(now) + MINUTE_MS + MINUTE_SETTLE_MS;
}

/**
 * 这么多个币放不放得进盘中那一份预算：每个币每分钟一次 candleSnapshot（20 权重），放得进按 1m 拉，放不进改 allMids（2 权重，
 * 所有币一次）——production 约 15 个币、staging 约 5 个币（票面原写约 50 个，按的是 IP 全额 1200）。
 */
export function intrabarMode(coins: number, weightPerMinute: number): IntrabarMode {
  return coins * hlInfoWeight("candleSnapshot", 0) <= weightPerMinute ? "candles" : "mids";
}

/** 还有没有要盯的（所有者答过「没有」的，区间两侧都是 null、也不是开盘待定）。 */
export function hasLevels(watch: IntrabarWatch): boolean {
  return watch.openPending || watch.below !== null || watch.above !== null;
}

/** 这根里已收盘的这些分钟有没有碰到触发区间（开盘待定的：有一分钟就算）。 */
export function watchTriggered(watch: IntrabarWatch, minutes: readonly ArchiveCandle[]): boolean {
  const inside = minutes.filter((row) => row.time >= watch.from && row.time < watch.to);
  if (watch.openPending) return inside.length > 0;
  const below = watch.below === null ? null : safeBN(watch.below);
  const above = watch.above === null ? null : safeBN(watch.above);
  return inside.some(
    (row) =>
      (below !== null && safeBN(row.low).lte(below)) ||
      (above !== null && safeBN(row.high).gte(above)),
  );
}

/** 一次 allMids 采样并进那一分钟的合成 1m（开盘 = 这一分钟的第一笔采样；成交量不知道，记 0）。 */
export function mergeMidSample(
  current: ArchiveCandle | null,
  minute: number,
  price: string,
): ArchiveCandle {
  if (current === null || current.time !== minute) {
    return { time: minute, open: price, high: price, low: price, close: price, volume: "0" };
  }
  const mid = safeBN(price);
  return {
    ...current,
    high: mid.gt(safeBN(current.high)) ? price : current.high,
    low: mid.lt(safeBN(current.low)) ? price : current.low,
    close: price,
  };
}

/**
 * 在 `minute` 这一分钟采样之后，合成 1m 收录到哪：上次采样就在这一分钟或上一分钟 → 接着算（之前的分钟都已收盘）；断了一分钟
 * 以上（alarm 晚到）→ 从这一分钟重新算起。`through` = 这一分钟（它还没收盘）。
 */
export function sampledCoverage(previous: MinuteCoverage | null, minute: number): MinuteCoverage {
  if (previous !== null && previous.through >= minute - MINUTE_MS) {
    return { from: previous.from, through: Math.max(previous.through, minute) };
  }
  return { from: minute, through: minute };
}

/**
 * 按 1m 拉某个币：已收录的一段接得上要的起点（这根的开盘）就从它的末端接着拉，否则从要的起点重拉、收录从那里重新算起。
 * 到当前这一分钟为止都已收录 → null（不用拉）。
 */
export function candleFetchPlan(
  coverage: MinuteCoverage | null,
  needFrom: number,
  now: number,
): { readonly fetchFrom: number; readonly coverageFrom: number } | null {
  const currentMinute = minuteOf(now);
  const continues = coverage !== null && coverage.from <= needFrom && coverage.through >= needFrom;
  const plan = continues
    ? { fetchFrom: coverage.through, coverageFrom: coverage.from }
    : { fetchFrom: needFrom, coverageFrom: needFrom };
  return plan.fetchFrom >= currentMinute ? null : plan;
}
