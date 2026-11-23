// K 线周期常量 —— 直接从跨平台 datafeed 的唯一 TV/HL 映射派生。默认 15m（见 PRD 决策表）。
// 分档照 mockup screen-chart.jsx：周期条只摆 `5m 15m 1H 4H 1D` 五档 + `More`，
// 其余九档收进 More sheet（SIGLA-476 的 14 档一档不少，只是从常驻降级为二级入口）。
import {
  TV_SUPPORTED_RESOLUTIONS,
  tvResolutionToHlInterval,
  type TradingViewResolution,
} from "@sigla/charting-library/datafeed";

export interface KlineInterval {
  /** HL interval token，同时是 testID / accessibilityLabel 的稳定标识（勿随显示样式改）。 */
  readonly label: string;
  /** 稿的显示写法：分钟小写 m，小时/天/周大写 H/D/W，月沿用 1M。 */
  readonly display: string;
  readonly res: TradingViewResolution;
}

/** `1h` → `1H`、`1d` → `1D`、`1w` → `1W`；分钟档与 `1M`（月）原样。 */
export function toIntervalDisplay(label: string): string {
  return label.replace(/[hdw]$/, (unit) => unit.toUpperCase());
}

export const KLINE_INTERVALS: ReadonlyArray<KlineInterval> = TV_SUPPORTED_RESOLUTIONS.map((res) => {
  const label = tvResolutionToHlInterval(res);
  return { label, display: toIntervalDisplay(label), res };
});

/** 稿摆在周期条上的五档。 */
export const PRIMARY_INTERVAL_RESOLUTIONS: ReadonlyArray<TradingViewResolution> = [
  "5",
  "15",
  "60",
  "240",
  "1D",
];

export const PRIMARY_KLINE_INTERVALS: ReadonlyArray<KlineInterval> =
  PRIMARY_INTERVAL_RESOLUTIONS.map((res) => {
    const interval = KLINE_INTERVALS.find((candidate) => candidate.res === res);
    if (interval === undefined) throw new Error(`Unsupported primary resolution: ${res}`);
    return interval;
  });

/** More sheet 承载的其余档位，顺序沿用 TV 真相源。 */
export const OVERFLOW_KLINE_INTERVALS: ReadonlyArray<KlineInterval> = KLINE_INTERVALS.filter(
  (interval) => !PRIMARY_INTERVAL_RESOLUTIONS.includes(interval.res),
);

export const DEFAULT_INTERVAL: TradingViewResolution = "15";
