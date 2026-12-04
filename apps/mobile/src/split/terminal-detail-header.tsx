import type { ReactNode } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";

import { useThemeColors } from "../platform/theme/useThemeColors.ts";
import { EmptyState, GlassIconButton, IconButton, supportsLiquidGlass } from "../ui/index.ts";

// 终端详情页页头（IOSTerminal / IPadSplit）：返回 Inbox、真实终端标题、工作目录 · 电脑副标题、
// 更多菜单和「别的设备刚输入过」提示。窗格指示与视图切换依赖 SIGO-201 / ADR-0012，本期不放。
// 手机页头居中排列；iPad 右栏左对齐、没有返回键（左侧栏一直可见）。

export type TerminalDetailLayout = "phone" | "tablet";

export interface TerminalDetailHeaderProps {
  readonly layout: TerminalDetailLayout;
  readonly title: string;
  readonly subtitle: string;
  readonly onBack?: (() => void) | undefined;
  /** 右侧「更多」等动作；不传时留同宽占位，保持标题居中。 */
  readonly trailing?: ReactNode;
  /** 页头下方的提示（别的设备刚输入过）。 */
  readonly notice?: ReactNode;
}

/** 返回 Inbox：iOS 26+ 用系统玻璃圆，旧系统和 Android 用实底圆形直箭头。 */
function BackToInbox({ onPress }: { readonly onPress: () => void }) {
  if (supportsLiquidGlass(Platform))
    return (
      <GlassIconButton
        name="arrow-back"
        accessibilityLabel="Back to Inbox"
        onPress={onPress}
        testID="terminal-back-inbox"
      />
    );
  return (
    <IconButton
      name="arrow-back"
      tone="strong"
      size={36}
      accessibilityLabel="Back to Inbox"
      onPress={onPress}
      testID="terminal-back-inbox"
    />
  );
}

export function TerminalDetailHeader({
  layout,
  title,
  subtitle,
  onBack,
  trailing,
  notice,
}: TerminalDetailHeaderProps) {
  const colors = useThemeColors();
  const phone = layout === "phone";
  return (
    <View style={{ backgroundColor: colors.surfaceTerminal }} testID="terminal-detail-header">
      <View style={phone ? styles.phoneRow : styles.tabletRow}>
        {phone ? onBack && <BackToInbox onPress={onBack} /> : null}
        <View style={phone ? styles.centeredTitles : styles.startTitles}>
          <Text
            accessibilityRole="header"
            numberOfLines={1}
            className="text-title font-semibold text-fg"
          >
            {title}
          </Text>
          <Text numberOfLines={1} className="text-caption text-fg-subtle">
            {subtitle}
          </Text>
        </View>
        <View style={phone ? styles.trailing : undefined}>{trailing}</View>
      </View>
      {notice !== undefined && (
        <View style={phone ? styles.centeredNotice : styles.startNotice}>{notice}</View>
      )}
    </View>
  );
}

/** 双栏右栏还没有选终端。 */
export function NoTerminalSelected() {
  return (
    <View style={styles.empty}>
      <EmptyState
        icon="terminal-outline"
        title="Select a terminal"
        text="Open a terminal from Inbox or Spaces on the left to view and type here."
        testID="split-detail-empty"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  phoneRow: {
    minHeight: 54,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 16,
  },
  tabletRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 8,
  },
  centeredTitles: { flex: 1, minWidth: 0, alignItems: "center" },
  startTitles: { flex: 1, minWidth: 0, alignItems: "flex-start" },
  trailing: { minWidth: 44, alignItems: "flex-end" },
  centeredNotice: { alignItems: "center", paddingBottom: 8, paddingHorizontal: 16 },
  startNotice: { alignItems: "flex-start", paddingHorizontal: 20, paddingBottom: 8 },
  empty: { flex: 1, justifyContent: "center", padding: 24 },
});
