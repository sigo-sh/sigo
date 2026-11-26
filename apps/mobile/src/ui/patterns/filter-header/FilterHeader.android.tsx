// 带筛选的页头，Android（AndroidInbox 画板）：M3 top app bar 加一排可横向滚动的筛选 chip，
// 选中的 chip 前带对勾。
import { ScrollView, StyleSheet, View } from "react-native";

import { Chip } from "../../primitives/chip/Chip.tsx";
import { TopAppBar } from "../top-app-bar/TopAppBar.android.tsx";
import type { FilterHeaderProps } from "./filterHeaderProps.ts";

export function FilterHeader({ title, filter, actions }: FilterHeaderProps) {
  return (
    <View>
      <TopAppBar title={title} {...(actions && { actions })} />
      {filter && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          accessibilityLabel={filter.label}
          contentContainerStyle={styles.chips}
        >
          {filter.options.map(({ value, label, testID }) => {
            const on = value === filter.value;
            return (
              <Chip
                key={value}
                on={on}
                {...(on && { leftIcon: "checkmark" as const })}
                onPress={() => filter.onSelect(value)}
                {...(testID !== undefined && { testID })}
              >
                {label}
              </Chip>
            );
          })}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  chips: { gap: 8, paddingHorizontal: 16, paddingTop: 4, paddingBottom: 8 },
});
