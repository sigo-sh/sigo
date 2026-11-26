// Android 页面顶栏（AndroidInbox 画板）：Material 3 small top app bar，64dp 高，标题 title-lg（M3 titleLarge 22/28、400），
// 左右留白 16。iOS 用大标题，不走这个件。
import { Text, View } from "react-native";

import { androidMetrics } from "../../../platform/theme/shape.generated.ts";

const BAR_HEIGHT = androidMetrics["top-app-bar-height"];

export function TopAppBar({ title }: { title: string }) {
  return (
    <View style={{ height: BAR_HEIGHT }} className="flex-row items-center px-4">
      <Text
        accessibilityRole="header"
        numberOfLines={1}
        className="flex-1 text-title-lg font-normal text-foreground"
      >
        {title}
      </Text>
    </View>
  );
}
