// tone → 文字色的唯一出处。Herdbeat 没有交易涨跌 / 预测结果语义，只保留通用状态色。
//   · `neutral` = 三级文字（零值 / 无数据 / 未触发）；
//   · 不传 tone = 主文字色（无语义色；遮罩态也走这一档）。
export type TextTone = "success" | "warning" | "info" | "destructive" | "neutral";

const TONE_TEXT: Record<TextTone, string> = {
  success: "text-success",
  warning: "text-warning",
  info: "text-info",
  destructive: "text-destructive",
  neutral: "text-text-3",
};

/** tone → 文字色类名；`undefined` = 主文字色。 */
export function toneClass(tone: TextTone | undefined): string {
  return tone === undefined ? "text-foreground" : TONE_TEXT[tone];
}
