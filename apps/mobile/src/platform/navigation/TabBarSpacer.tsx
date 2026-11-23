// 滚动内容末尾的占位块（SIGLA-555），高度等于 tab bar 盖住的那段。
//
// 放在 contentContainer **内部**（`ListFooterComponent` / ScrollView 末子节点）而不是给滚动容器
// 加外边距：内容仍要能滚到 bar 下方（稿的层级表达就是「导航浮在内容之上」），只是滚到底时
// 最后一行能完整露出来。把内边距加在外面会让内容永远进不了玻璃层，那就白改了。
//
// 高度只取 `insets.bottom`（SIGLA-942 / ADR-0157 Addendum 决策 1）：NativeTabs 给每个 tab 屏包了一层
// 新的 `SafeAreaProvider`，那里的 `insets.bottom` 已含 bar 高（iOS 26 实测 83 = 34 home indicator + 49 bar）；
// 系统 bar 高度官方不可测，也就不再有任何高度常量。tab 之外（root Stack overlay）只剩 home indicator。
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

export function TabBarSpacer() {
  const insets = useSafeAreaInsets();
  return <View style={{ height: insets.bottom }} />;
}
