// 自建原语 · bot 头像（稿 `MobileBotAvatar`）：交易主题形状剪影 + 一对「K 线眼」（一高一矮两根圆角竖条，全套同尺寸）。
// 形状 / 颜色来自 bot 的 `avatar`（`@sigla/bot`），几何见 `botAvatarGeometry.ts`、色值见 `fixedColors.botAvatar`。
// 纯装饰，读屏名归所在的行 / 胶囊 / 选择按钮。
import Svg, { G, Path, Rect } from "react-native-svg";

import type { BotAvatarColor, BotAvatar as BotAvatarValue } from "@sigla/bot";

import { fixedColors } from "../../ui";
import { BOT_SHAPE_GEOMETRY } from "./botAvatarGeometry";

type Paint = readonly [fill: string, eye: string];
// 键对齐 `@sigla/bot` 的封闭集合：色板少一色 / 多一色 tsc 即红
const PALETTE: Readonly<Record<BotAvatarColor, Paint>> = fixedColors.botAvatar.palette;

/** 稿里常用档：策略列表的归属行 14（SIGLA-1883）· 26 档（策略详情 / 摘要）· 聊天顶栏胶囊 32 · 新建弹层形状格 36 · Templates 紧凑行 44 · 列表行 / 旧模板卡 52 · Templates 详情 72 · 空对话 80 · 新建弹层预览 88 · 资料页 112 · 新建 / 编辑 sheet 预览 120。 */
export type BotAvatarSize = 14 | 26 | 32 | 36 | 44 | 52 | 72 | 80 | 88 | 112 | 120;

export function BotAvatar({
  avatar,
  size,
  testID,
}: {
  readonly avatar: BotAvatarValue;
  readonly size: BotAvatarSize;
  readonly testID?: string;
}) {
  const { d, round, s, tx, ty, ex, ey } = BOT_SHAPE_GEOMETRY[avatar.shape];
  const [fill, eye] = PALETTE[avatar.color];
  return (
    <Svg
      testID={testID}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      width={size}
      height={size}
      viewBox="0 0 100 100"
    >
      <G transform={`translate(${tx} ${ty}) scale(${s})`}>
        <Path d={d} fill={fill} stroke={fill} strokeWidth={round} strokeLinejoin="round" />
      </G>
      <G transform={`translate(${ex - 50} ${ey - 46.5})`}>
        <Rect x={37} y={37} width={9} height={19} rx={4.5} fill={eye} />
        <Rect x={54} y={44} width={9} height={12} rx={4.5} fill={eye} />
      </G>
    </Svg>
  );
}
