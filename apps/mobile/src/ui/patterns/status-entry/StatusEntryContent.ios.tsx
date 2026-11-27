// 状态列表行内容，iOS（IOSInbox 画板）：状态点跟在标题后，时长 body 字号，请求摘要用 request-text 槽。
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
        {status}
        {time !== "" && <Text className="text-body text-fg-subtle">{time}</Text>}
      </View>
      {request && (
        <Text numberOfLines={2} className="text-body text-fg-request">
          {request}
        </Text>
      )}
      <View style={styles.line}>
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
