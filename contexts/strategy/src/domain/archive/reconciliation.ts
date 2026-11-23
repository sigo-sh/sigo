import BigNumber from "bignumber.js";

import type { ArchiveCandle } from "../value-objects/marketData";

// 每日对账（spec §6 / §9）：归档里由 15m 聚合出的 1h / 4h / 1d，逐根和 HL 自己的同周期 K 线比。HL 是行情的权威源
//（ADR-0083），不一致就记告警事件；要不要更正（以 HL 原生值生成新修订，见 `revisions.ts`）由人工确认后再触发。
// 数值按十进制比大小（"77534.0" 与 "77534" 相等），不按字符串比。

export const CANDLE_FIELDS = ["open", "high", "low", "close", "volume"] as const;

export type CandleField = (typeof CANDLE_FIELDS)[number] | "n";

export type CandleMismatch =
  /** HL 有、归档没有（归档已经越过这根，属于漏洞）。 */
  | { readonly kind: "missing_in_archive"; readonly time: number }
  /** 归档有、HL 没有。 */
  | { readonly kind: "missing_in_hl"; readonly time: number }
  | { readonly kind: "field_mismatch"; readonly time: number; readonly fields: CandleField[] };

/** 两根同一时刻的 K 线哪些字段不等。 */
export function differingFields(archived: ArchiveCandle, native: ArchiveCandle): CandleField[] {
  const fields: CandleField[] = CANDLE_FIELDS.filter(
    (field) => !new BigNumber(archived[field]).isEqualTo(native[field]),
  );
  if (archived.n !== undefined && native.n !== undefined && archived.n !== native.n)
    fields.push("n");
  return fields;
}

/**
 * 比对 `[from, to)` 内的两组 K 线；只比到 `archivedThrough`（归档该周期已收录到的末端，不含）为止——还没轮到聚合的桶
 * 不算漏洞。结果按时间升序。
 */
export function reconcileCandles(input: {
  readonly archived: readonly ArchiveCandle[];
  readonly native: readonly ArchiveCandle[];
  readonly from: number;
  readonly to: number;
  readonly archivedThrough: number;
}): CandleMismatch[] {
  const end = Math.min(input.to, input.archivedThrough);
  const inWindow = (candle: ArchiveCandle) => candle.time >= input.from && candle.time < end;
  const archived = new Map(input.archived.filter(inWindow).map((candle) => [candle.time, candle]));
  const native = new Map(input.native.filter(inWindow).map((candle) => [candle.time, candle]));
  const times = [...new Set([...archived.keys(), ...native.keys()])].sort((a, b) => a - b);
  const mismatches: CandleMismatch[] = [];
  for (const time of times) {
    const ours = archived.get(time);
    const theirs = native.get(time);
    if (ours === undefined) mismatches.push({ kind: "missing_in_archive", time });
    else if (theirs === undefined) mismatches.push({ kind: "missing_in_hl", time });
    else {
      const fields = differingFields(ours, theirs);
      if (fields.length > 0) mismatches.push({ kind: "field_mismatch", time, fields });
    }
  }
  return mismatches;
}
