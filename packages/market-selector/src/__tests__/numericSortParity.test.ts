/**
 * 对拍（ADR-0151 决策 2）：排序键从 BigNumber 降为 `number | null` 后，在真实主网快照上
 * 每个排序预设给出的顺序必须与旧 BigNumber 比较器逐项一致。
 *
 * 快照：`fixtures/mainnetMarketsSnapshot.json`，全部 perp dex + spot 的 wire 原值（见文件内 capturedAt / source）。
 * 指标按 perps `Ticker` / spot `SpotTicker` 同口径在 BigNumber 里算：成交额 = dayNtlVlm，
 * 涨跌 = (markPx − prevDayPx) / prevDayPx（prevDayPx ≤ 0 缺失），OI = openInterest × markPx。
 */
import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { sortBySortPreset } from "../core/ordering";
import { MARKET_SELECTOR_SORT_PRESETS, type MarketSelectorSortPreset } from "../core/views";
import { toSelectorMetrics, type SelectorFacets } from "../facets/selectorFacets";
import snapshot from "./fixtures/mainnetMarketsSnapshot.json";

interface SnapshotRow {
  readonly key: string;
  readonly markPx: string;
  readonly prevDayPx: string;
  readonly dayNtlVlm: string;
  readonly openInterest: string | null;
}

interface BigNumberMetrics {
  readonly volume24h: BigNumber | null;
  readonly priceChange24h: BigNumber | null;
  readonly openInterest: BigNumber | null;
}

function bigNumberMetricsOf(row: SnapshotRow): BigNumberMetrics {
  const markPx = new BigNumber(row.markPx);
  const prevDayPx = new BigNumber(row.prevDayPx);
  return {
    volume24h: new BigNumber(row.dayNtlVlm),
    priceChange24h: prevDayPx.gt(0) ? markPx.minus(prevDayPx).dividedBy(prevDayPx) : null,
    openInterest: row.openInterest === null ? null : new BigNumber(row.openInterest).times(markPx),
  };
}

// ── 旧比较器原样搬来当判官（ADR-0151 之前的 ordering.ts）───────────────────────────────
type Direction = "asc" | "desc";
const LEGACY_PRESET_ORDER: Readonly<
  Record<MarketSelectorSortPreset, { metric: keyof BigNumberMetrics; direction: Direction }>
> = {
  volume: { metric: "volume24h", direction: "desc" },
  gainers: { metric: "priceChange24h", direction: "desc" },
  losers: { metric: "priceChange24h", direction: "asc" },
  openInterest: { metric: "openInterest", direction: "desc" },
};

function legacyCompareMetric(
  left: BigNumber | null,
  right: BigNumber | null,
  direction: Direction,
): number {
  const a = left !== null && left.isFinite() ? left : null;
  const b = right !== null && right.isFinite() ? right : null;
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  const ascending = a.comparedTo(b) ?? 0;
  return direction === "asc" ? ascending : -ascending;
}

interface LegacyRecord {
  readonly key: string;
  readonly metrics: BigNumberMetrics;
}

function legacySort(
  records: ReadonlyArray<LegacyRecord>,
  preset: MarketSelectorSortPreset,
): ReadonlyArray<string> {
  const { metric, direction } = LEGACY_PRESET_ORDER[preset];
  return [...records]
    .sort(
      (left, right) =>
        legacyCompareMetric(left.metrics[metric], right.metrics[metric], direction) ||
        legacyCompareMetric(left.metrics.volume24h, right.metrics.volume24h, "desc") ||
        (left.key === right.key ? 0 : left.key < right.key ? -1 : 1),
    )
    .map((record) => record.key);
}
// ────────────────────────────────────────────────────────────────────────────────────

const ROWS: ReadonlyArray<SnapshotRow> = snapshot.rows;

const LEGACY_RECORDS: ReadonlyArray<LegacyRecord> = ROWS.map((row) => ({
  key: row.key,
  metrics: bigNumberMetricsOf(row),
}));

const FACETS: ReadonlyArray<SelectorFacets> = LEGACY_RECORDS.map(({ key, metrics }) => ({
  kind: "spot",
  key,
  ticker: key,
  searchTerms: [],
  isFavorite: false,
  quote: "USDC",
  isStrict: true,
  isSelectorListed: true,
  isHiddenFromAllTab: false,
  listingOrder: { universe: "spot", ordinal: 0 },
  metrics: toSelectorMetrics(metrics),
}));

describe("数值排序键 × 真实主网快照对拍（ADR-0151）", () => {
  it("快照规模足够且含大量同值（兜底规则被实际走到）", () => {
    expect(ROWS.length).toBeGreaterThan(500);
    const zeroVolume = ROWS.filter((row) => new BigNumber(row.dayNtlVlm).isZero()).length;
    expect(zeroVolume).toBeGreaterThan(10);
  });

  it.each(MARKET_SELECTOR_SORT_PRESETS)(
    "%s：number 比较器与 BigNumber 比较器顺序完全一致",
    (preset) => {
      const numeric = sortBySortPreset(FACETS, preset).map((facets) => facets.key);
      expect(numeric).toEqual(legacySort(LEGACY_RECORDS, preset));
    },
  );
});
