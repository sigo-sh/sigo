// Android 首页标签栏（AndroidInbox 画板）：Material 3 NavigationBar。80dp 高（底部再让出系统导航条），
// surface-container 底；选中项图标外套 64×32 的 pill，底色 primary-dim（M3 secondary/primary container），
// 标签加粗；角标是 M3 error 色的小胶囊。Android 不做玻璃。
import { Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { androidMetrics } from "../../../platform/theme/shape.generated.ts";
import { useThemeColors } from "../../../platform/theme/useThemeColors.ts";
import { Icon } from "../../primitives/icon/Icon.tsx";
import {
  badgeText,
  tabAccessibilityLabel,
  type TabBarItem,
  type TabBarProps,
} from "../home-tab-bar/tabBarProps.ts";

/** M3 NavigationBar 高度（不含系统导航条）与标签区底部留白；有系统手势条时取更大的安全区。 */
const BAR_HEIGHT = androidMetrics["navigation-bar-height"];
const MIN_BOTTOM = androidMetrics["navigation-bar-bottom"];

function NavigationBadge({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <View
      accessible={false}
      className="absolute right-[12px] top-0 h-[16px] min-w-[16px] items-center justify-center rounded-full bg-destructive px-[4px]"
    >
      <Text className="text-caption text-destructive-foreground">
        {badgeText(count)}
      </Text>
    </View>
  );
}

function NavigationItem<Key extends string>({
  item,
  selected,
  onSelect,
}: {
  item: TabBarItem<Key>;
  selected: boolean;
  onSelect: (key: Key) => void;
}) {
  const colors = useThemeColors();
  return (
    <Pressable
      testID={`tab-${item.key}`}
      accessibilityRole="tab"
      accessibilityState={{ selected }}
      accessibilityLabel={tabAccessibilityLabel(item)}
      onPress={() => onSelect(item.key)}
      className="flex-1 items-center justify-center gap-[4px]"
    >
      <View
        testID={`tab-${item.key}-pill`}
        className={`h-[32px] w-[64px] items-center justify-center rounded-full ${selected ? "bg-primary-dim" : ""}`}
      >
        <Icon
          accessible={false}
          name={item.icon}
          size={22}
          color={selected ? colors.accentDimForeground : colors.mutedForeground}
        />
        <NavigationBadge count={item.badge ?? 0} />
      </View>
      <Text
        className={`text-label ${selected ? "font-bold text-foreground" : "font-medium text-muted-foreground"}`}
      >
        {item.label}
      </Text>
    </Pressable>
  );
}

export function NavigationBar<Key extends string>({ items, selected, onSelect }: TabBarProps<Key>) {
  const insets = useSafeAreaInsets();
  const bottom = Math.max(MIN_BOTTOM, insets.bottom);
  return (
    <View
      accessibilityRole="tablist"
      testID="navigation-bar"
      className="flex-row bg-card"
      style={{ height: BAR_HEIGHT - MIN_BOTTOM + bottom, paddingBottom: bottom }}
    >
      {items.map((item) => (
        <NavigationItem
          key={item.key}
          item={item}
          selected={item.key === selected}
          onSelect={onSelect}
        />
      ))}
    </View>
  );
}
