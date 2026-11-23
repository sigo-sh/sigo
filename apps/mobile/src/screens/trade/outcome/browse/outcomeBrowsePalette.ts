// Outcome 浏览卡行的着色（SIGLA-2166，照稿 `mobile-trade-outcome`）：
// - 多结果行按色板序号（`OutcomeCardRowDot.palette`）取 chart-1..3（= `fixedColors.predictionSeries` 前三档），
//   圆点 / 文字 / 18% 淡底同色；
// - Yes / No 用 outcome 语义色（`--outcome-yes` / `--outcome-no`，不随冷暖轴翻转）；
// - `none`（色板越界）不编造颜色：文字用前景色、底用中性 fill。
import type { OutcomeCardRow } from "@sigla/outcome";

import { fixedColors } from "../../../../ui";

/** 淡底透明度：稿里 `color-mix(… 18%, transparent)`。 */
const WASH_ALPHA = "2E";

export interface OutcomeRowPaint {
  /** 胶囊文字色。 */
  readonly color: string;
  /** 胶囊底（同色淡底，或中性 fill）。 */
  readonly wash: string;
  /** 行圆点色；`none` → undefined（壳画空心框）。 */
  readonly dotColor: string | undefined;
}

export interface OutcomeRowPaintTheme {
  readonly outcomeYes: string;
  readonly outcomeNo: string;
  readonly foreground: string;
  readonly fill2: string;
}

export function outcomeRowPaint(row: OutcomeCardRow, theme: OutcomeRowPaintTheme): OutcomeRowPaint {
  if (row.dot.kind === "side") {
    const color = row.dot.binarySide === 0 ? theme.outcomeYes : theme.outcomeNo;
    return { color, wash: `${color}${WASH_ALPHA}`, dotColor: color };
  }
  if (row.dot.kind === "palette") {
    const series = fixedColors.predictionSeries;
    const color = series[row.dot.index % series.length] ?? theme.foreground;
    return { color, wash: `${color}${WASH_ALPHA}`, dotColor: color };
  }
  return { color: theme.foreground, wash: theme.fill2, dotColor: undefined };
}
