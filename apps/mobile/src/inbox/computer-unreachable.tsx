import { Text, View } from "react-native";

import { Button } from "../ui/index.ts";

/**
 * 连不上的电脑（IOSStateOffline）：Inbox 顶部一张卡片，空心圆点 + 「某电脑 连不上」+ 原因，右侧「重试」。
 * 卡片底色是 card-plain（白底页面上的灰卡，深色是 #1C1C1E 档），圆点用空闲色描边。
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
      className="flex-row items-start gap-3 rounded-[22px] bg-card-plain px-4 py-[14px]"
    >
      <View className="mt-[5px] h-[10px] w-[10px] rounded-full border-2 border-status-idle" />
      <View className="flex-1 gap-[3px]">
        <Text className="text-body font-semibold text-foreground">{`${name} 连不上`}</Text>
        <Text className="text-label text-muted-foreground">{reason}</Text>
      </View>
      <Button size="small" variant="secondary" onPress={onRetry}>
        重试
      </Button>
    </View>
  );
}
