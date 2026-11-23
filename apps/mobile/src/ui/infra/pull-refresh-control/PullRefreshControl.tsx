// 下拉刷新控件（SIGLA-618 裁决③）—— RN 内置 `RefreshControl` 的主题化外壳。
// 全仓下拉刷新的唯一控件：6 处已裁屏（History orders/trades · Earn 两 tab · Vault 详情 ·
// Portfolio）经 `refreshControl` 传入；WS 推送覆盖的屏与 sheet 内列表一律不给——sheet 的
// `enablePanDownToClose` 与下拉刷新是同一个手势（清单见 docs/spikes/mobile-rn-libs/
// feel-layer-FINDINGS.md §五）。
//
// 🔒 `refreshing` 是**受控** prop：必须由真实 query 的 `isRefetching` 驱动，不准自己
// setTimeout 关掉（RN 官方 doc 明示，https://reactnative.dev/docs/refreshcontrol）。
// 🔒 必须把其余 props（尤其 `style` 与 `children`）原样透传给 `RefreshControl`（SIGLA-946）：Android 上
// ScrollView 不把它当子节点，而是 `cloneElement(refreshControl, { style }, <内层滚动器 />)` 把它变成
// `SwipeRefreshLayout` 外壳——丢了 `children` 内层滚动器就根本不挂载，列表空白、FlashList 的
// layoutManager 永不建（`stickyHeaderIndices` 首个 effect 即抛 LayoutManager is not initialized）。
// iOS 走的是「作为 ScrollView 子节点」那条分支，所以只在 Android 炸。
// 触觉（SIGLA-641）：只在**触发刷新那一刻**给一次 Light impact，刷新结束不再给——收尾是被动完成，
// 不是用户动作的结果（白名单铁律 1）。
import { RefreshControl, type RefreshControlProps } from "react-native";

import { hapticImpact } from "../../../platform/haptics/haptics";
import { useThemeColors } from "../../../platform/theme/useThemeColors";

export function PullRefreshControl({
  refreshing,
  onRefresh,
  ...hostProps
}: Omit<
  RefreshControlProps,
  // `onRefresh` 也要 Omit：RN 0.88 把它声明成可返回 Promise，交叉后本件的 `() => void` 契约被放宽。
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
      onRefresh={() => {
        hapticImpact();
        onRefresh();
      }}
      // iOS 转圈色与 Android 箭头色是两端各自的 prop，缺一端就落回平台默认蓝。
      tintColor={colors.mutedForeground}
      colors={[colors.mutedForeground]}
      progressBackgroundColor={colors.card}
    />
  );
}
