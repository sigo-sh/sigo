// 可点的提示卡片：上下两行文字（说明 + 主句），右侧一枚强调色「动作」胶囊，整张卡片是一个按钮。
// iOS 按 IOSInbox 接力卡片（圆角 20、左侧强调色淡底图标方块、600 字重、34pt 胶囊），
// Android 按 AndroidInbox 接力卡片（M3 surface-container 卡片，圆角 16、无图标方块、500 字重、40dp 胶囊）。
import { Pressable, StyleSheet, Text, View } from "react-native";

import { useMobilePlatform } from "../../../platform/theme/themeState.ts";
import { useThemeColors } from "../../../platform/theme/useThemeColors.ts";
import type { IconName } from "../../foundation/iconName.ts";
import { Icon } from "../../primitives/icon/Icon.tsx";

interface ActionCardProps {
  /** 上行说明，次要色小字。 */
  eyebrow: string;
  /** 下行主句。 */
  title: string;
  /** 右侧胶囊上的动作名。 */
  action: string;
  /** iOS 左侧图标方块；Android 画板没有方块，不显示。 */
  icon: IconName;
  disabled: boolean;
  onPress: () => void;
  testID?: string;
}

const TEXT = {
  ios: { eyebrow: "text-fg-muted", weight: "font-semibold" },
  android: { eyebrow: "text-fg-subtle", weight: "font-medium" },
} as const;

export function ActionCard({
  eyebrow,
  title,
  action,
  icon,
  disabled,
  onPress,
  testID,
}: ActionCardProps) {
  const colors = useThemeColors();
  const platform = useMobilePlatform();
  const spec = styles[platform];
  const text = TEXT[platform];
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={`${eyebrow}, ${title}, ${action}`}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.common.card, spec.card, { backgroundColor: colors.surfaceCardPlain }]}
    >
      {platform === "ios" && (
        <View style={[styles.ios.tile, { backgroundColor: colors.fillPrimaryDim }]}>
          <Icon name={icon} size={18} color={colors.fillPrimary} />
        </View>
      )}
      <View style={styles.common.body}>
        <Text numberOfLines={1} className={`text-label ${text.eyebrow}`}>
          {eyebrow}
        </Text>
        <Text numberOfLines={1} className={`text-callout text-fg ${text.weight}`}>
          {title}
        </Text>
      </View>
      <View style={[styles.common.action, spec.action, { backgroundColor: colors.fillPrimary }]}>
        <Text className={`text-body text-fg-on-primary ${text.weight}`}>{action}</Text>
      </View>
    </Pressable>
  );
}

const styles = {
  common: StyleSheet.create({
    card: {
      marginHorizontal: 16,
      flexDirection: "row",
      alignItems: "center",
      paddingRight: 8,
    },
    body: { flex: 1, minWidth: 0 },
    action: { justifyContent: "center", borderRadius: 999 },
  }),
  ios: StyleSheet.create({
    card: {
      marginTop: 8,
      marginBottom: 2,
      minHeight: 60,
      gap: 12,
      paddingLeft: 14,
      borderRadius: 20,
    },
    tile: {
      width: 34,
      height: 34,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
    },
    action: { height: 34, paddingHorizontal: 14 },
  }),
  android: StyleSheet.create({
    card: { marginVertical: 4, minHeight: 64, gap: 14, paddingLeft: 16, borderRadius: 16 },
    action: { height: 40, paddingHorizontal: 20 },
  }),
} as const;
