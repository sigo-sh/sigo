// 交易件 · 带符号着色文字（SIGLA-1605，ADR-0185）—— 盈亏 / 涨跌 / 资金费 / 收益这类带方向的数，
// 色取 `toneClass`（正 long · 负 short · 零 / 无数据 neutral）。
// `masked` 接 Hide balances（ADR-0137）：印掩码字形并去掉方向色（遮了数还染红绿 = 用颜色泄露方向），
// 落主文字色而非 neutral——「藏起来了」与「没数据」不能同色。只遮真有值的那一格：占位 `—` 别传 `masked`。
//
// 判据：套淡底的涨跌幅徽标 ⇒ `ChangeBadge`；标签在上数值在下 ⇒ `Stat`（`tone`）；左标签右数值 ⇒ `Row`（`tone`）；
// 嵌在别的 `Text` 里的一截着色字（不能另起字号）⇒ 直接 `toneClass`。
import { Text } from "react-native";

import { MASK_GLYPH } from "../../../platform/format/maskPnl";
import { toneClass, type SignedTone } from "../../foundation/toneClass";

/** 字号档（ADR-0186 阶梯）：`sm` label · `md` body（默认）· `lg` title-lg · `xl` display-sm。 */
export type SignedTextSize = "sm" | "md" | "lg" | "xl";

const SIZE_TEXT: Record<SignedTextSize, string> = {
  sm: "text-label",
  md: "text-body",
  lg: "text-title-lg",
  xl: "text-display-sm",
};

type SignedTextWeight = "regular" | "semibold" | "bold";

// 等宽走自带字重的 family（`font-mono-*`），别在 `font-mono` 上叠 `font-*`（family 归谁取决于 CSS 顺序）。
const FAMILY: Record<"mono" | "sans", Record<SignedTextWeight, string>> = {
  mono: { regular: "font-mono", semibold: "font-mono-semibold", bold: "font-mono-bold" },
  sans: {
    regular: "font-normal tabular-nums",
    semibold: "font-semibold tabular-nums",
    bold: "font-bold tabular-nums",
  },
};

interface SignedTextProps {
  readonly tone: SignedTone;
  /** 已格式化、带符号的数（`+$12.30` / `-0.84%`）；无数据传占位 `—` 配 `tone="neutral"`。 */
  readonly text: string;
  /** Hide balances：印掩码字形、去方向色。 */
  readonly masked?: boolean;
  readonly size?: SignedTextSize;
  readonly weight?: SignedTextWeight;
  /** 等宽数字体（金额列对齐）；默认比例字体 + tabular-nums。 */
  readonly mono?: boolean;
  readonly numberOfLines?: number;
  readonly testID?: string;
  /** 只收布局类（外边距 / `ml-auto` / `shrink`）。 */
  readonly className?: string;
}

export function SignedText({
  tone,
  text,
  masked = false,
  size = "md",
  weight = "bold",
  mono = false,
  numberOfLines,
  testID,
  className,
}: SignedTextProps) {
  return (
    <Text
      testID={testID}
      numberOfLines={numberOfLines}
      className={`${SIZE_TEXT[size]} ${FAMILY[mono ? "mono" : "sans"][weight]} ${toneClass(masked ? undefined : tone)} ${className ?? ""}`}
    >
      {masked ? MASK_GLYPH : text}
    </Text>
  );
}
