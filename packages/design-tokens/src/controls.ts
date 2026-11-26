// 按钮语义词表：web / mobile Button 的 variant / size 取值集合的类型契约。
// 只有名字，没有样式值——高度各壳按平台取（CONTROL_HEIGHTS），颜色各壳走自己的 token 槽。
// 各壳实现写 `satisfies Record<ButtonVariant, …>` / `Record<ButtonSize, …>`：少实现一个名字即 tsc 红。

/**
 * 按钮外观。去掉 Berth 的交易方向与预测结果变体。
 * `accent` 是品牌强调色实底（accent + accent-foreground）：web 的强调按钮、mobile 主 CTA 的默认变体。
 */
export const BUTTON_VARIANTS = [
  "accent",
  "primary",
  "secondary",
  "outline",
  "ghost",
  "link",
  "destructive",
] as const;
export type ButtonVariant = (typeof BUTTON_VARIANTS)[number];

/** 按钮尺寸档。像素高度各壳按平台取。 */
export const BUTTON_SIZES = ["small", "regular", "large"] as const;
export type ButtonSize = (typeof BUTTON_SIZES)[number];
