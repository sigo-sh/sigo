import { Text, View } from "react-native";

import { Button } from "../ui/index.ts";

/**
 * 连不上的电脑（IOSStateOffline）：Inbox 顶部一张卡片，空心圆点 + 「某电脑 连不上」+ 原因，右侧「重试」。
 * 卡片底色是 card-plain token（浅色是白底页面上的灰卡，深色取它的 dark mode 档），圆点用 status-idle 描边。
 */
export function ComputerUnreachable({
  name,
  reason,
  onRetry,
  testID,
}: {
  name: string;
  reason: string;
  onRetry: () => void;
  testID?: string;
}) {
  return (
    <View
      accessibilityRole="summary"
      testID={testID}
      className="flex-row items-start gap-3 rounded-grouped bg-surface-card-plain px-4 py-banner-pad"
    >
      <View className="mt-dot-offset h-2.5 w-2.5 rounded-full border-2 border-status-idle" />
      <View className="flex-1 gap-line-gap">
        <Text className="text-body font-semibold text-fg">{`${name} unreachable`}</Text>
        <Text className="text-label text-fg-muted">{reason}</Text>
      </View>
      <Button size="small" variant="secondary" onPress={onRetry}>
        Retry
      </Button>
    </View>
  );
}
