// 状态列表行内容，Android（AndroidInbox 画板，Material 3）：状态点放在说明行前，时长 label 字号，
// 请求摘要用 request-text 槽（Android mode 是 on-surface-variant）。
import { StyleSheet, Text, View } from "react-native";

import type { StatusEntryContentProps } from "./statusEntryProps.ts";

export function StatusEntryContent({
  title,
  status,
  time,
  request,
  tag,
  meta,
}: StatusEntryContentProps) {
  return (
    <>
      <View style={styles.line}>
        {title}
        {time !== "" && <Text className="text-label text-fg-subtle">{time}</Text>}
      </View>
      {request && (
        <Text numberOfLines={2} className="text-body text-fg-request">
          {request}
        </Text>
      )}
      <View style={styles.line}>
        {status}
        {tag}
        <Text numberOfLines={1} className="shrink text-label text-fg-subtle">
          {meta}
        </Text>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: "row", alignItems: "center", gap: 6 },
});
