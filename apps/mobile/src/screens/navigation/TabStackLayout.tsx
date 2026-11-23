// 每个 tab 内的一层 native Stack（SIGLA-1696 / ADR-0203 决策 3）：NativeTabs 直挂的屏拿不到导航栏，套一层 Stack
// 才有原生导航栏（expo-router NativeTabs 的标准接法）。栈里只有该 tab 的根屏——push 屏仍挂 root Stack
// 以盖住 tab bar（RootLayout）。默认无头：屏内渲染 `Header` 时才由它声明 `headerShown`。
// 这层也承载屏级 URL 参数：用户点按底栏时 NativeTabs `navigate(<tab>)` 不带 params，会清空 tab 路由自身的
// params；参数落在这层 Stack 的路由上才不受影响（SIGLA-1401；当年的消费者 Explore 子 tab 自 SIGLA-2081 起是 root Stack push 页）。
import { Stack } from "expo-router";

import { useThemeColors } from "../../platform/theme/useThemeColors";

export function TabStackLayout() {
  const colors = useThemeColors();
  return (
    <Stack
      screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}
    />
  );
}
