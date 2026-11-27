// 带前导方块的列表行骨架：iOS 按 IOSInbox 画板（前导下移 12、正文带 hairline 底线），
// Android 按 AndroidInbox 画板（Material 3 三行 list item，最小高 72，前导与正文间距 16，无分隔线）。
// 只管布局、分隔与离线淡化，内容由调用方给；平台差异经 useMobilePlatform() 取，不在页面里分叉样式。
import type { ReactNode } from "react";
import { Pressable, StyleSheet, View, type PressableProps } from "react-native";

import { androidMetrics } from "../../../platform/theme/shape.generated.ts";
import { useMobilePlatform, type MobilePlatform } from "../../../platform/theme/themeState.ts";
import { useThemeColors } from "../../../platform/theme/useThemeColors.ts";

/** 挂在行下的缩进：nested 给子行（helper），footer 给列表尾的折叠行，都按前导方块对齐。 */
const INSETS = {
  ios: { nested: 38, footer: 64 },
  android: { nested: 36, footer: 16 },
} as const satisfies Record<MobilePlatform, { nested: number; footer: number }>;

export function useListItemInsets(): { nested: number; footer: number } {
  return INSETS[useMobilePlatform()];
}

interface ListItemProps extends Omit<PressableProps, "style" | "children"> {
  leading: ReactNode;
  children: ReactNode;
  /** 不可用（如电脑离线）时整行淡化。 */
  dimmed?: boolean;
  /** iPad 侧栏里右栏正在看的那一行：accent 淡底（IPadSplit，线 D Q3）。 */
  selected?: boolean;
}

export function ListItem({
  leading,
  children,
  dimmed = false,
  selected = false,
  ...pressable
}: ListItemProps) {
  const colors = useThemeColors();
  const platform = useMobilePlatform();
  const spec = styles[platform];
  return (
    <Pressable
      {...pressable}
      style={[spec.row, { backgroundColor: colors.surfaceCanvas }, dimmed && styles.common.dimmed]}
    >
      {/* 淡底叠在不透明的 background 上：行下面是左滑动作，直接换成半透明底会透出来。 */}
      {selected && (
        <View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, { backgroundColor: colors.accentDim }]}
        />
      )}
      <View style={spec.leading}>{leading}</View>
      <View style={[styles.common.body, spec.body, { borderBottomColor: colors.line }]}>
        {children}
      </View>
    </Pressable>
  );
}

const styles = {
  common: StyleSheet.create({
    body: { flex: 1, minWidth: 0 },
    dimmed: { opacity: 0.55 },
  }),
  ios: StyleSheet.create({
    row: { flexDirection: "row", gap: 12, paddingLeft: 20 },
    leading: { paddingTop: 12 },
    body: {
      gap: 1,
      paddingVertical: 10,
      paddingRight: 16,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
  }),
  android: StyleSheet.create({
    row: {
      minHeight: androidMetrics["list-item-height"],
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 16,
      paddingHorizontal: 16,
      paddingVertical: 12,
    },
    leading: {},
    body: { gap: 2 },
  }),
} as const;
