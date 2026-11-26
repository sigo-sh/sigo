// Android 页面顶栏（AndroidInbox 画板）：Material 3 small top app bar，64dp 高，标题 title-lg（M3 titleLarge 22/28、400），
// 左右留白 16；有返回时左侧是 48dp 的返回图标，右侧动作同为 48dp 图标按钮。iOS 用大标题，不走这个件。
import { Pressable, Text, View } from "react-native";

import { androidMetrics } from "../../../platform/theme/shape.generated.ts";
import { useThemeColors } from "../../../platform/theme/useThemeColors.ts";
import type { IconName } from "../../foundation/iconName.ts";
import { Icon } from "../../primitives/icon/Icon.tsx";
import type { HeaderAction } from "../filter-header/filterHeaderProps.ts";

const BAR_HEIGHT = androidMetrics["top-app-bar-height"];
const ICON_BUTTON = 48;
const NO_ACTIONS: readonly HeaderAction[] = [];

function BarIcon({
  icon,
  accessibilityLabel,
  onPress,
  testID,
}: {
  icon: IconName;
  accessibilityLabel: string;
  onPress: () => void;
  testID?: string | undefined;
}) {
  const colors = useThemeColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      {...(testID !== undefined && { testID })}
      style={{ width: ICON_BUTTON, height: ICON_BUTTON }}
      className="items-center justify-center rounded-full active:bg-fill-2"
    >
      <Icon accessible={false} name={icon} size={22} color={colors.mutedForeground} />
    </Pressable>
  );
}

export function TopAppBar({
  title,
  onBack,
  actions = NO_ACTIONS,
}: {
  title: string;
  /** 左侧返回（子页面用）。 */
  onBack?: () => void;
  actions?: readonly HeaderAction[];
}) {
  return (
    <View
      style={{ height: BAR_HEIGHT }}
      className={`flex-row items-center gap-1 ${onBack ? "pl-1" : "pl-4"} ${actions.length ? "pr-1" : "pr-4"}`}
    >
      {onBack && <BarIcon icon="arrow-back" accessibilityLabel="返回" onPress={onBack} />}
      <Text
        accessibilityRole="header"
        numberOfLines={1}
        className="flex-1 text-title-lg font-normal text-foreground"
      >
        {title}
      </Text>
      {actions.map(({ icon, accessibilityLabel, onPress, testID }) => (
        <BarIcon
          key={accessibilityLabel}
          icon={icon}
          accessibilityLabel={accessibilityLabel}
          onPress={onPress}
          testID={testID}
        />
      ))}
    </View>
  );
}
