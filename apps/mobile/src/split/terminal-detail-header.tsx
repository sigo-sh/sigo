import { StyleSheet, Text, View } from "react-native";

import type { TerminalLink } from "../terminal-link.ts";
import { EmptyState } from "../ui/index.ts";

// iPad 右栏（IPadSplit）顶部：终端标题和它在哪（地址 · core）。只读 / 接管状态、回复框沿用终端页本身。

export function TerminalDetailHeader({ link, title }: { link: TerminalLink; title: string }) {
  return (
    <View style={styles.header} testID="split-detail-header">
      <Text
        numberOfLines={1}
        accessibilityRole="header"
        className="text-title font-semibold text-foreground"
      >
        {title}
      </Text>
      <Text numberOfLines={1} className="text-label text-text-3">
        {`${link.reference.address} · ${link.reference.coreId}`}
      </Text>
    </View>
  );
}

/** 双栏右栏还没有选终端。 */
export function NoTerminalSelected() {
  return (
    <View style={styles.empty}>
      <EmptyState
        icon="terminal-outline"
        title="选择一个终端"
        text="从左侧 Inbox 或 Spaces 打开终端，在这里查看和接管。"
        testID="split-detail-empty"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  header: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 8, gap: 1 },
  empty: { flex: 1, justifyContent: "center", padding: 24 },
});
