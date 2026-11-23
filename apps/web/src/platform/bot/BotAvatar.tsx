// bot 头像（稿 `MobileBotAvatar`）：交易主题形状剪影 + 一对「K 线眼」。形状 / 颜色来自 bot 的 `avatar`（`@sigla/bot`），
// 几何见 `botAvatarGeometry.ts`（与 mobile 同一份稿源），色值是稿里的固定色板（不随明暗主题变）。
// 纯装饰，读屏名归所在的行 / 按钮。
import type { BotAvatar as BotAvatarValue } from "@sigla/bot";

import { BOT_SHAPE_GEOMETRY } from "./botAvatarGeometry";
import { BOT_AVATAR_PALETTE } from "./botAvatarPalette";

export function BotAvatar({
  avatar,
  size,
  className,
}: {
  readonly avatar: BotAvatarValue;
  readonly size: number;
  readonly className?: string;
}) {
  const { d, round, s, tx, ty, ex, ey } = BOT_SHAPE_GEOMETRY[avatar.shape];
  const [fill, eye] = BOT_AVATAR_PALETTE[avatar.color];
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 100 100"
      className={className}
      data-testid="bot-avatar"
    >
      <g transform={`translate(${tx} ${ty}) scale(${s})`}>
        <path d={d} fill={fill} stroke={fill} strokeWidth={round} strokeLinejoin="round" />
      </g>
      <g transform={`translate(${ex - 50} ${ey - 46.5})`}>
        <rect x={37} y={37} width={9} height={19} rx={4.5} fill={eye} />
        <rect x={54} y={44} width={9} height={12} rx={4.5} fill={eye} />
      </g>
    </svg>
  );
}
