import { Text, View } from "react-native";

import { Button } from "./ui/index.ts";

/**
 * 连接中断横幅（IOSStateReconnect）：等你处理色的淡底卡片，标题说明断在哪，副行提醒草稿还在、
 * 没送达的输入不会自动重放；右侧「重连」由用户决定何时重连。
 */
export function TerminalConnectionBanner({
  title,
  onRetry,
}: {
  title: string;
  onRetry: () => void;
}) {
  return (
    <View
      accessibilityRole="alert"
      testID="terminal-connection-banner"
      className="mx-4 my-1 flex-row items-center gap-3 rounded-banner bg-status-attention-dim px-banner-pad py-3"
    >
      <View className="flex-1">
        <Text className="text-body font-semibold text-foreground">{title}</Text>
        <Text className="text-label text-muted-foreground">
          草稿已保留。重连后先恢复查看，没送达的输入不会自动重放，再发送即重新接管。
        </Text>
      </View>
      <Button size="small" variant="secondary" accessibilityLabel="重新连接" onPress={onRetry}>
        重连
      </Button>
    </View>
  );
}
