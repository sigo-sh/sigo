import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { useThemeColors } from "../platform/theme/useThemeColors.ts";
import type { SplitLayout } from "./split-layout.ts";

// 双栏壳（IPadSplit）：左栏 Inbox / Spaces，右栏终端详情。窄窗口只显示其中一栏，等于手机的页面切换。
// 两栏在两种布局下都占同一个树位置，跨断点切换时不重新挂载：选中的终端、草稿和接管状态都留在原组件里。

export function SplitShell({
  layout,
  showSidebar,
  sidebar,
  detail,
}: {
  layout: SplitLayout;
  /** 窄窗口时显示左栏（首页）而不是右栏（终端）；双栏时两栏都显示。 */
  showSidebar: boolean;
  sidebar: ReactNode;
  detail: ReactNode;
}) {
  const colors = useThemeColors();
  return (
    <View style={styles.row}>
      <View
        testID="split-sidebar"
        style={
          layout.split
            ? [
                styles.sidebar,
                {
                  width: layout.sidebarWidth,
                  // 侧栏底用 background 而不是 sidebar token：Inbox 行为左滑动作铺了不透明的 background 底。
                  backgroundColor: colors.surfaceCanvas,
                  borderRightColor: colors.line,
                },
              ]
            : showSidebar
              ? styles.fill
              : styles.hidden
        }
      >
        {sidebar}
      </View>
      <View
        testID="split-detail"
        style={layout.split || !showSidebar ? styles.fill : styles.hidden}
      >
        {detail}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flex: 1, flexDirection: "row" },
  fill: { flex: 1 },
  hidden: { display: "none" },
  sidebar: { borderRightWidth: StyleSheet.hairlineWidth },
});
