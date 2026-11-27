// 列表分组标题（组名 + 计数）：iOS 按 IOSInbox 画板（组名 600 前景色，计数次要色并排），
// Android 按 AndroidInbox 画板（Material 3 list subheader：「组名 · 计数」一行，500 字重，强调色）。
import { Text, View } from "react-native";

import { useMobilePlatform } from "../../../platform/theme/themeState.ts";

export function ListSectionHeader({ label, count }: { label: string; count: number }) {
  if (useMobilePlatform() === "android")
    return (
      <Text
        accessibilityRole="header"
        className="px-4 pb-1 pt-4 text-body font-medium text-fill-primary"
      >
        {`${label} · ${count}`}
      </Text>
    );
  return (
    <View className="flex-row items-baseline gap-1.5 px-5 pb-1 pt-3.5">
      <Text accessibilityRole="header" className="text-body font-semibold text-fg">
        {label}
      </Text>
      <Text className="text-body text-fg-subtle">{count}</Text>
    </View>
  );
}
