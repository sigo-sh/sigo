// 下拉刷新控件：RN 内置 `RefreshControl` 的主题化外壳。
// `refreshing` 是受控 prop：必须由真实 query 的 isRefetching 驱动，不准自己 setTimeout 关掉。
// 其余 props（尤其 style 与 children）原样透传：Android 上 ScrollView 会把 refreshControl
// clone 成 SwipeRefreshLayout 外壳，丢了 children 内层滚动器就不会挂载。
import { RefreshControl, type RefreshControlProps } from "react-native";

import { useThemeColors } from "../../../platform/theme/useThemeColors";

export function PullRefreshControl({
  refreshing,
  onRefresh,
  ...hostProps
}: Omit<
  RefreshControlProps,
  "tintColor" | "colors" | "progressBackgroundColor" | "onRefresh"
> & {
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const colors = useThemeColors();
  return (
    <RefreshControl
      {...hostProps}
      refreshing={refreshing}
      onRefresh={onRefresh}
      tintColor={colors.mutedForeground}
      colors={[colors.mutedForeground]}
      progressBackgroundColor={colors.card}
    />
  );
}
