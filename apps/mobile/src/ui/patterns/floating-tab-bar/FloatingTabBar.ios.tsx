// iOS 首页标签栏（IOSInbox 画板）：底部悬浮玻璃胶囊，62pt 高、内边距 4，选中项是 selected 底的内胶囊、
// 用 accent 着色；外圈带 glass-highlight 内描边和落影。iOS 26+ 用 SwiftUI glassEffect（GlassBackdrop），
// 更早的 iOS 用 glass / glass-edge token 的半透明面兜底。只有一块玻璃，不需要 GlassEffectContainer。
import { Platform, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useElevations } from "../../../platform/theme/elevation.ts";
import { useThemeColors } from "../../../platform/theme/useThemeColors.ts";
import { supportsLiquidGlass } from "../../foundation/liquidGlass.ts";
import { GlassBackdrop } from "../../primitives/glass-backdrop/GlassBackdrop.tsx";
import { Icon } from "../../primitives/icon/Icon.tsx";
import {
  badgeText,
  tabAccessibilityLabel,
  type TabBarItem,
  type TabBarProps,
} from "../home-tab-bar/tabBarProps.ts";

/** 胶囊外沿到屏幕底边的最小距离；有 Home 指示条时贴着安全区略往下收。 */
const MIN_BOTTOM = 16;

/** 内容区要给悬浮标签栏让出的底部高度（胶囊 62 + 留白）。 */
export const FLOATING_TAB_BAR_CLEARANCE = 96;

function TabBadge({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <View
      accessible={false}
      className="absolute left-[60px] top-[4px] h-[18px] min-w-[18px] items-center justify-center rounded-full bg-badge px-[5px]"
    >
      <Text className="text-caption font-semibold text-destructive-foreground">
        {badgeText(count)}
      </Text>
    </View>
  );
}

function FloatingTab<Key extends string>({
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
      className={`h-[54px] w-[104px] items-center justify-center gap-[2px] rounded-full ${selected ? "bg-selected" : ""}`}
    >
      <Icon
        accessible={false}
        name={item.icon}
        size={24}
        color={selected ? colors.accent : colors.foreground}
      />
      <Text
        className={`text-caption-sm ${selected ? "font-semibold text-accent" : "font-medium text-foreground"}`}
      >
        {item.label}
      </Text>
      <TabBadge count={item.badge ?? 0} />
    </Pressable>
  );
}

export function FloatingTabBar<Key extends string>({
  items,
  selected,
  onSelect,
}: TabBarProps<Key>) {
  const colors = useThemeColors();
  const { floating } = useElevations();
  const insets = useSafeAreaInsets();
  const glass = supportsLiquidGlass(Platform);
  const highlight = colors.glassHighlight ?? "transparent";
  return (
    <View
      pointerEvents="box-none"
      className="absolute inset-x-0 items-center"
      style={{ bottom: Math.max(MIN_BOTTOM, insets.bottom - 4) }}
    >
      <View
        accessibilityRole="tablist"
        testID="floating-tab-bar"
        className={`h-[62px] flex-row items-center rounded-full p-[4px] ${glass ? "" : "border-[0.5px] border-glass-edge bg-glass"}`}
        style={{
          boxShadow: [`inset 0px 1px 0px ${highlight}`, floating].filter(Boolean).join(", "),
        }}
      >
        {glass && <GlassBackdrop shape="capsule" />}
        {items.map((item) => (
          <FloatingTab
            key={item.key}
            item={item}
            selected={item.key === selected}
            onSelect={onSelect}
          />
        ))}
      </View>
    </View>
  );
}
