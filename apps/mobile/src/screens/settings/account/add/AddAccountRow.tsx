// Add account 页的一项：一张卡（左圆形图标块 + 标题 + 副标题 + 右箭头，稿 `Av2Card`）。私有件，只有本页用。
import type { ReactNode } from "react";
import { Text, View } from "react-native";

import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import { Card, Icon, type IconName } from "../../../../ui";

export function AddAccountRow({
  icon,
  title,
  subtitle,
  onPress,
  testID,
}: {
  readonly icon: IconName;
  readonly title: string;
  /** 文本副标题同时作读屏提示；带复数的 ReactNode 副标题（Plural）不进读屏提示。 */
  readonly subtitle: ReactNode;
  readonly onPress: () => void;
  readonly testID: string;
}) {
  const colors = useThemeColors();
  return (
    <Card
      testID={testID}
      accessibilityLabel={title}
      {...(typeof subtitle === "string" ? { accessibilityHint: subtitle } : {})}
      onPress={onPress}
      pad="row"
      className="min-h-[72px] flex-row items-center gap-3"
    >
      <View className="h-[32px] w-[32px] items-center justify-center rounded-full bg-fill-2">
        <Icon name={icon} size={16} color={colors.foreground} />
      </View>
      <View className="min-w-0 flex-1">
        <Text className="text-title font-bold text-foreground">{title}</Text>
        <Text className="font-normal mt-0.5 text-body text-muted-foreground">{subtitle}</Text>
      </View>
      <Icon name="chevron-forward" size={16} color={colors.text3} />
    </Card>
  );
}
