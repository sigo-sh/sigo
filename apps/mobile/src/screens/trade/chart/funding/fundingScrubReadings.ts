// scrub 读数表（SIGLA-635）—— 手指落在某个采样点上时，**两条序列各读什么**，在这里一次算完。
//
// 为什么预先算成表：读数要在 UI 线程零 `runOnJS` 地跟手（ADR-0120 决策 2），而 `i18n.date` 与
// BigNumber 格式化都只能在 JS 线程跑 ⇒ 渲染期把「索引 → 文案」整张表备好，worklet 只按索引取。
//
// 🔒 本文件**不实现任何格式化**（格式化函数由调用方注入，同 `probabilityScrubReadings` 的纪律），
// 也不认主题色：只做「几何点索引 ↔ 行」的对齐 + 「该读数在零轴哪一侧」的判定。
import type { AggregatedMarketFundingRate } from "@sigla/perps";

/** 索引空间 = `fundingChartGeometry` 的点序号；两条序列同宽同点数，故共用一套索引。 */
export interface FundingScrubFormat {
  /** 行时间戳 → 十字线跟随的时间文案。 */
  readonly time: (time: AggregatedMarketFundingRate["time"]) => string;
  /** 费率（BigNumber，带符号）→ 读数文案。 */
  readonly rate: (value: AggregatedMarketFundingRate["fundingRate"]) => string;
}

export interface FundingScrubSeries {
  /** 各索引上的读数文案。 */
  readonly texts: readonly string[];
  /** 各索引上的读数是否落在零轴下方（见 `isBelowZeroAxis`）。 */
  readonly isNegative: readonly boolean[];
}

/**
 * 该值画出来会落在**零轴下方**吗。判据 `isNegative() && !isZero()` 与两处同源：
 * 几何把 `-0` 投在零线上（`Math.min(0, -0) === 0`），BigNumber 也把 `-0` 渲成不带负号的 `0`
 * ⇒ 三者（点在线的哪侧 / 文案有没有负号 / 读数染什么色）恒同向。
 *
 * 🔒 未 scrub 时那个末值读数也必须走这一个判据，否则 `-0` 会出现「文案不带负号、色却是跌色」。
 */
export function isBelowZeroAxis(value: AggregatedMarketFundingRate["fundingRate"]): boolean {
  return value.isNegative() && !value.isZero();
}

export interface FundingScrubReadings {
  readonly timestamps: readonly string[];
  readonly funding: FundingScrubSeries;
  readonly cumulative: FundingScrubSeries;
}

function seriesOf(
  values: ReadonlyArray<AggregatedMarketFundingRate["fundingRate"]>,
  rate: FundingScrubFormat["rate"],
): FundingScrubSeries {
  return { texts: values.map(rate), isNegative: values.map(isBelowZeroAxis) };
}

export function fundingScrubReadings(
  rows: ReadonlyArray<AggregatedMarketFundingRate>,
  format: FundingScrubFormat,
): FundingScrubReadings {
  const only = rows.length === 1 ? rows[0] : undefined;
  // 单点时 `fundingChartGeometry` 把唯一那点复制成左右两端（它的 `plotValues`）；两个点画的本就是
  // 同一行，读数表跟着复制才对得上索引——不是造数。
  const plotRows = only === undefined ? rows : [only, only];

  return {
    timestamps: plotRows.map((row) => format.time(row.time)),
    funding: seriesOf(
      plotRows.map((row) => row.fundingRate),
      format.rate,
    ),
    cumulative: seriesOf(
      plotRows.map((row) => row.cumulativeFundingRate),
      format.rate,
    ),
  };
}
