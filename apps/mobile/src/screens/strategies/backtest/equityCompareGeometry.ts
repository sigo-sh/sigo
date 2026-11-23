// 回测权益图的几何换算（2026-11-23 策略稿 v68 `mobile-strategy-backtest`）：策略权益与同期买入持有两条线共用一个纵轴（两条的
// 最小 / 最大值一起定刻度），外加三条等分横向网格线。只是画坐标：十进制串在这里换成数，金额本身不参与任何计算。
import { safeBN } from "@sigla/shared-kernel";

export interface EquityComparePoint {
  readonly equity: string;
  readonly buyAndHold: string;
}

export interface EquityCompareGeometry {
  /** 策略权益折线的 SVG path（`M x y L …`）。 */
  readonly strategy: string;
  /** 买入持有折线的 SVG path。 */
  readonly hold: string;
  /** 三条横向网格线的 y。 */
  readonly grid: readonly number[];
}

/** 上下各留的边距（px），线条不贴边。 */
const PAD = 8;
/** 喂图前降到至多这么多点（只要形状；1m / 5m 回测可上万点）。 */
const MAX_POINTS = 120;

/** 等距抽样到至多 `MAX_POINTS` 个点，首尾保留。 */
function sample<T>(points: readonly T[]): readonly T[] {
  if (points.length <= MAX_POINTS) return points;
  const step = (points.length - 1) / (MAX_POINTS - 1);
  return Array.from({ length: MAX_POINTS }, (_, slot) => points[Math.round(slot * step)]);
}

/** SVG 坐标保留一位小数（几何，不是展示数字）。 */
const coord = (value: number) => Math.round(value * 10) / 10;

export function equityCompareGeometry(
  points: readonly EquityComparePoint[],
  width: number,
  height: number,
): EquityCompareGeometry | null {
  if (points.length < 2 || width <= 0 || height <= PAD * 2) return null;
  const shown = sample(points);
  const strategy = shown.map((point) => safeBN(point.equity).toNumber());
  const hold = shown.map((point) => safeBN(point.buyAndHold).toNumber());
  const all = [...strategy, ...hold];
  const min = Math.min(...all);
  const max = Math.max(...all);
  const span = max - min || 1;
  const usable = height - PAD * 2;
  const x = (index: number) => (index / (shown.length - 1)) * width;
  const y = (value: number) => PAD + (1 - (value - min) / span) * usable;
  const path = (values: readonly number[]) =>
    values
      .map((value, index) => `${index === 0 ? "M" : "L"}${coord(x(index))} ${coord(y(value))}`)
      .join(" ");
  return {
    strategy: path(strategy),
    hold: path(hold),
    grid: [0, 0.5, 1].map((fraction) => PAD + fraction * usable),
  };
}
