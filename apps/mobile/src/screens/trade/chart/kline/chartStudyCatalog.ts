// 指标图例的两段常驻快捷键，照 mockup screen-chart.jsx：主图 overlay 三格 + 分隔线 + 副图四格。
// 名字必须逐字命中 TradingView `getStudiesList()`（= study 的 description），否则
// `chartStudyOperations` 的 catalog 守卫会挡下。
export const QUICK_STUDIES = [
  { label: "MA", name: "Moving Average" },
  { label: "EMA", name: "Moving Average Exponential" },
  { label: "BOLL", name: "Bollinger Bands" },
] as const;

/**
 * 副图（独立 pane）快捷键。稿写的是 `VOLUME MACD KDJ RSI`——
 * **KDJ 在 vendored TradingView v27 里不存在**（全 bundle 零命中），同族最近的是 `Stochastic`
 * （%K/%D，无 J 线）。拿 Stochastic 顶着 KDJ 的名字印出去是撒谎，故这一格按真名摆 `STOCH`。
 */
export const SUB_STUDIES = [
  { label: "VOLUME", name: "Volume" },
  { label: "MACD", name: "MACD" },
  { label: "STOCH", name: "Stochastic" },
  { label: "RSI", name: "Relative Strength Index" },
] as const;

/** 默认挂上的副图——稿的图表下方常驻成交量柱。 */
export const DEFAULT_STUDY_NAMES: ReadonlyArray<string> = ["Volume"];

export function isQuickOverlayStudy(name: string): boolean {
  return QUICK_STUDIES.some((study) => study.name === name);
}
