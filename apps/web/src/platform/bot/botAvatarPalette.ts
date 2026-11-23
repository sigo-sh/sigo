// bot 头像固定色板（稿 `MobileBotAvatar`）：身份色不随明暗主题变。
import type { BotAvatarColor } from "@sigla/bot";

type Paint = readonly [fill: string, eye: string];

// 键对齐 `@sigla/bot` 的封闭集合：色板少一色 / 多一色 tsc 即红
export const BOT_AVATAR_PALETTE: Readonly<Record<BotAvatarColor, Paint>> = {
  red: ["#ef4444", "#ffffff"],
  orange: ["#f97316", "#1f1a14"],
  amber: ["#fbbf24", "#1f1a14"],
  green: ["#22c55e", "#1f1a14"],
  teal: ["#14b8a6", "#1f1a14"],
  cyan: ["#06b6d4", "#1f1a14"],
  blue: ["#3b82f6", "#ffffff"],
  indigo: ["#6366f1", "#ffffff"],
  violet: ["#8b5cf6", "#ffffff"],
  fuchsia: ["#d946ef", "#ffffff"],
  pink: ["#ec4899", "#ffffff"],
  slate: ["#64748b", "#ffffff"],
};

/** 色板主色（颜色选择器的色点用）。 */
export function botAvatarFill(color: BotAvatarColor): string {
  return BOT_AVATAR_PALETTE[color][0];
}
