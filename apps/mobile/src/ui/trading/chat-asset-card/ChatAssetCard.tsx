// 交易件 · 聊天里的资产卡（SIGLA-1673，稿 `MobileChatAssetCard`）：bot 工具结果的一行持仓 / 挂单 / 行情 / K 线——币种圆标 +
// 标题 / 副标 +（可选）行尾小图；非币种卡用 `leading` 换掉币标 + 等宽带符号值 + 可点时的 chevron。`card` 灰面板、圆角 `rounded-card`，排在 bot 气泡外全宽（不嵌进气泡）。
// 数值原样显示调用方给的串（tone 由调用方按符号投好），本件不做任何格式化。
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import type { SignedTone } from "../../foundation/toneClass";
import { Icon } from "../../primitives/icon/Icon";
import { Coin } from "../coin/Coin";
import { SignedText } from "../signed-text/SignedText";

/** 行首：币种符号（喂 `Coin` 圆标），或非币种卡（如账户表现）自带的图标。 */
type ChatAssetCardLeading =
  | { readonly sym: string; readonly leading?: never }
  | { readonly leading: ReactNode; readonly sym?: never };

type ChatAssetCardProps = ChatAssetCardLeading & {
  readonly title: string;
  readonly subtitle: ReactNode;
  /** 值前的行尾小图（如 K 线走势线，SIGLA-1824）；没有就不占位。 */
  readonly chart?: ReactNode;
  /** 行尾带符号值；没有就不占位。 */
  readonly value?: { readonly text: string; readonly tone: SignedTone };
  /** 不传 = 不可点（不画 chevron）。 */
  readonly onPress?: () => void;
  readonly accessibilityHint?: string;
  readonly testID?: string;
};

// 度量照稿写 px（NativeWind inlineRem=14，rem 档会缩一圈）；圆角取 `RAD` 卡片档（`rounded-card`），与线程里其它 bot 卡同档
const CARD = "flex-row items-center gap-[10px] rounded-card bg-card px-[14px] py-[12px]";

export function ChatAssetCard({
  sym,
  leading,
  title,
  subtitle,
  chart,
  value,
  onPress,
  accessibilityHint,
  testID,
}: ChatAssetCardProps) {
  const colors = useThemeColors();
  const body = (
    <>
      {sym === undefined ? leading : <Coin sym={sym} size={32} />}
      <View className="min-w-0 flex-1">
        <Text className="text-body font-bold text-foreground" numberOfLines={1}>
          {title}
        </Text>
        <Text className="text-label text-text-3" numberOfLines={1}>
          {subtitle}
        </Text>
      </View>
      {chart}
      {value !== undefined && (
        <SignedText tone={value.tone} text={value.text} mono weight="semibold" numberOfLines={1} />
      )}
      {onPress !== undefined && <Icon name="chevron-forward" size={14} color={colors.text3} />}
    </>
  );
  if (onPress === undefined)
    return (
      <View testID={testID} className={CARD}>
        {body}
      </View>
    );
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      {...(accessibilityHint === undefined ? {} : { accessibilityHint })}
      onPress={onPress}
      className={`${CARD} active:opacity-60`}
    >
      {body}
    </Pressable>
  );
}
