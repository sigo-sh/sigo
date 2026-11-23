// 按钮语义词表（ADR-0331 §5）：两壳 Button 的 variant / size 取值集合的**类型契约**。
// 只有名字，没有样式值——高度各壳按平台取（CONTROL_HEIGHTS），颜色各壳走自己的 token 槽。
// 两壳实现各自写 `satisfies Record<ButtonVariant, …>` / `Record<ButtonSize, …>`：少实现一个名字即 tsc 红。

/** 按钮外观。`buy` / `sell` = 交易方向（涨跌色）；`outcomeYes` / `outcomeNo` = 预测市场结果色，不随涨跌配色偏好翻转。 */
export const BUTTON_VARIANTS = [
  "primary",
  "secondary",
  "outline",
  "ghost",
  "link",
  "destructive",
  "buy",
  "sell",
  "outcomeYes",
  "outcomeNo",
] as const;
export type ButtonVariant = (typeof BUTTON_VARIANTS)[number];

/** 按钮尺寸档。`small` / `regular` / `large` 的像素高度各壳按平台取。 */
export const BUTTON_SIZES = ["small", "regular", "large"] as const;
export type ButtonSize = (typeof BUTTON_SIZES)[number];
