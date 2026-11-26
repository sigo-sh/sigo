// 带筛选的页头，iOS（IOSInbox 画板）：左上角玻璃胶囊「当前项 ⌄」下拉，下面是大标题。
import { StyleSheet, Text, View } from "react-native";

import { useThemeColors } from "../../../platform/theme/useThemeColors.ts";
import { GlassBackdrop } from "../../primitives/glass-backdrop/GlassBackdrop.tsx";
import { Icon } from "../../primitives/icon/Icon.tsx";
import { Menu } from "../menu/Menu.tsx";
import type { FilterHeaderProps } from "./filterHeaderProps.ts";

export function FilterHeader({ title, filter }: FilterHeaderProps) {
  const colors = useThemeColors();
  // 当前值不在列表里（筛选的那台电脑已移除）时，胶囊显示第一项（「全部」）。
  const current =
    filter?.options.find((option) => option.value === filter.value) ?? filter?.options[0];
  const currentLabel = current ? (current.triggerLabel ?? current.label) : "";
  return (
    <View>
      {filter && (
        <View style={styles.bar}>
          <Menu
            title={filter.label}
            testID={filter.testID}
            accessibilityLabel={`${filter.label}，当前${currentLabel}`}
            value={filter.value}
            options={filter.options.map(({ value, label }) => ({ value, label }))}
            onSelect={filter.onSelect}
          >
            <View style={styles.capsule}>
              <GlassBackdrop shape="capsule" />
              <Text className="text-body font-medium text-foreground">{currentLabel}</Text>
              <Icon accessible={false} name="chevron-down" size={12} color={colors.foreground} />
            </View>
          </Menu>
        </View>
      )}
      <Text
        accessibilityRole="header"
        style={styles.title}
        className="text-display font-bold text-foreground"
      >
        {title}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { height: 52, flexDirection: "row", alignItems: "center", paddingHorizontal: 16 },
  capsule: {
    height: 44,
    paddingHorizontal: 16,
    borderRadius: 999,
    overflow: "hidden",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  title: {
    paddingTop: 6,
    paddingHorizontal: 20,
    paddingBottom: 4,
  },
});
