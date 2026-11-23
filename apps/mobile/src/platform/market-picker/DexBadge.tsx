import type { ReactNode } from "react";
import { Pressable, Text } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

// picker 既有 MpTag：头部与选择器共用同一份徽标。
export function MarketListTag({
  children,
  testID,
}: {
  readonly children: ReactNode;
  readonly testID?: string;
}) {
  return (
    <Text
      testID={testID}
      className="bg-fill-2 text-muted-foreground overflow-hidden rounded-xs px-[5px] font-mono-semibold text-caption leading-[15px]"
    >
      {children}
    </Text>
  );
}

export function DexBadge({
  dex,
  testID,
  onPress,
  onLongPress,
}: {
  readonly dex: string;
  readonly testID: string;
  readonly onPress?: () => void;
  readonly onLongPress?: () => void;
}) {
  const { i18n } = useLingui();
  if (onPress === undefined) return <MarketListTag testID={testID}>{dex}</MarketListTag>;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={dex}
      accessibilityHint={i18n._(msg({ message: `HIP-3 market deployed by ${ph({ dex })}` }))}
      onPress={onPress}
      onLongPress={onLongPress}
      hitSlop={4}
    >
      <MarketListTag>{dex}</MarketListTag>
    </Pressable>
  );
}
