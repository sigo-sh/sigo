// React Query 的 focus 信号在 RN 下的接线（SIGLA-622 / SIGLA-654）。
//
// 为什么必须手接：React Query 的 `focusManager` 自带监听是浏览器的 `visibilitychange`
// （`typeof window !== 'undefined' && window.addEventListener`），RN 有 `window` 但没有
// `addEventListener` → 装不上任何监听 → `isFocused()` 恒为 true。后果是 **App 从后台回前台
// 不触发任何 refetch**：非 WS 链路的读（订单历史 / vault / staking / 资金费率…）一直是切出去
// 那一刻的旧值，且没有自愈信号。官方 RN 集成文档要求把 `AppState` 桥进 `focusManager`：
// https://tanstack.com/query/latest/docs/framework/react/react-native
//
// 与官方片段的两点出入（语义等价，理由如下）：
//   1. 用 `focusManager.setEventListener` 而不是组件里的 `useEffect` + `setFocused`——本壳的
//      bootstrap 全在模块级（对称 `startMobileThemeRuntime()`），且 `setEventListener` 自带
//      「换监听先清旧的」，Fast Refresh 下不会叠监听。
//   2. 不做官方片段里的 `Platform.OS !== "web"` 分流：本壳没有 web target（无 `react-native-web`、
//      无 web script）。⚠️ 将来真要上 Expo Web 得补这一刀——`setEventListener` 是**替换**语义，
//      web 上照接 AppState 等于把自带的 `visibilitychange` 废掉，而 AppState 在 web 不发 change。
//
// 🔴 连带效应（有意为之）：`focusManager` 一旦被真正驱动，所有 `refetchInterval` 轮询在后台
// 期会暂停（query-core `queryObserver.ts`：`refetchIntervalInBackground || focusManager.isFocused()`）。
// 这与 `ScreenDemandBoundary` 后台释放 WS 订阅（ADR-0115）同向——后台不打 HL。
//
// SIGLA-654：「哪些读不吃 focus 信号」的配置已下放到各 context 的 `queryOptions`
//（`refetchOnWindowFocus: false`），本文件只做纯 AppState ↔ focusManager 桥接。
import { AppState } from "react-native";
import { focusManager, type QueryClient } from "@tanstack/react-query";

/**
 * 把 RN `AppState` 桥进 React Query 的 `focusManager`。
 *
 * React Query 的 `focusManager` 自带监听是浏览器的 `visibilitychange`
 * （`typeof window !== 'undefined' && window.addEventListener`），RN 有 `window` 但没有
 * `addEventListener` → 装不上任何监听 → `isFocused()` 恒为 true。后果是 **App 从后台回前台
 * 不触发任何 refetch**：非 WS 链路的读一直是切出去那一刻的旧值。
 * 官方 RN 集成文档要求把 `AppState` 桥进 `focusManager`：
 * https://tanstack.com/query/latest/docs/framework/react/react-native
 */
export function configureQueryAppFocus(_queryClient: QueryClient): void {
  focusManager.setEventListener((setFocused) => {
    // iOS 的 "inactive"（下拉通知中心 / 来电浮层 / 应用切换器）按未聚焦处理：与官方片段一致的
    // `status === "active"`，回到 active 时再统一补一次重取。
    const subscription = AppState.addEventListener("change", (status) => {
      setFocused(status === "active");
    });
    return () => subscription.remove();
  });
}
