/**
 * 迷你走势线（THE BOARD / Markets 表共用）：candle 快照 → SVG polyline 点列（纯函数）。
 *
 * 输入是 shared-kernel 的中立 `Candle` 原语（`mapCandle` 解出来的那个），**不是 HL 线格式**——
 * 换句话说这层只认领域对象，谁去取、取几根不归它管。
 *
 * 金融算术（取值域、归一化）全程 BigNumber；`.toNumber()` **只在最后一步落到像素坐标**
 * ——那是渲染几何，不是金融值。
 */
import BigNumber from "bignumber.js";

import { safeBN, type Candle } from "@sigla/shared-kernel";

/** 迷你线的画布（THE BOARD 设计稿 `.spk`：58×16）；Markets 表传自己的几何（88×32）。 */
export interface SparklineGeometry {
  readonly width: number;
  readonly height: number;
}

export const SPARKLINE_GEOMETRY: SparklineGeometry = { width: 58, height: 16 };

/**
 * 收盘价序列 → `<polyline points>` 串。
 *
 * · 不足两根 / 全是坏值 → `null`（**画不出走势就不画**，不补一条编出来的线）。
 * · 全平（24h 内收盘价没动过）→ 一条居中的水平线。那是真相，不是缺数据。
 * · y 轴按**本行自己的** [min, max] 归一化：迷你线只表达形状，跨行比高度没有意义。
 */
export function sparklinePoints(
  candles: readonly Candle[],
  geometry: SparklineGeometry = SPARKLINE_GEOMETRY,
): string | null {
  return closeSeriesPoints(
    candles.map((candle) => candle.c),
    geometry,
  );
}

/** 收盘价十进制串序列 → `<polyline points>` 串（规则同 `sparklinePoints`；bot 的 `hl.candles` 卡只带收盘价）。 */
export function closeSeriesPoints(
  values: readonly string[],
  geometry: SparklineGeometry = SPARKLINE_GEOMETRY,
): string | null {
  const closes = values.map((value) => safeBN(value)).filter((close) => close.gt(0));
  if (closes.length < 2) return null;

  const min = BigNumber.min(...closes);
  const max = BigNumber.max(...closes);
  const span = max.minus(min);
  const stepX = geometry.width / (closes.length - 1);

  return closes
    .map((close, index) => {
      // 全平时 span=0：给中线，避免 0/0。
      const ratio = span.isZero() ? new BigNumber(0.5) : close.minus(min).dividedBy(span);
      // SVG 的 y 轴朝下 ⇒ 高价在上要取反。
      const y = new BigNumber(geometry.height).multipliedBy(new BigNumber(1).minus(ratio));
      // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding, quote-format-gate/no-bare-tofixed-display -- SVG points 串的 x,y 本身用逗号分隔，渲染几何不是展示数字，本地化小数点/千分位会与 SVG 语法冲突
      return `${(index * stepX).toFixed(2)},${y.toNumber().toFixed(2)}`;
    })
    .join(" ");
}
