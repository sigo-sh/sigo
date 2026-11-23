// React Query 的 online 信号在 RN 下的接线（SIGLA-714）——与 `queryAppFocus.ts` 同层同型。
//
// 为什么必须手接：React Query 的 `onlineManager` 自带监听是浏览器的 `window.addEventListener
// ("online"/"offline")`，RN 有 `window` 但没有 `addEventListener` ⇒ 装不上任何监听 ⇒
// `isOnline()` **恒为 true**。后果是 `networkMode: "online"` 这一整档形同没写：飞行模式 / 隧道 /
// 电梯里照样把请求发出去，失败后再按「服务器错误」退避重试，而不是挂起等网络回来。
// 官方 RN 集成文档要求把 netinfo 桥进 `onlineManager`：
// https://tanstack.com/query/latest/docs/framework/react/react-native
//
// 🔒 **不是第二个健康源**：`packages/shared-kernel` 的 `SharedInfoTransport` / `InfoTransportHealth`
// 报的是「HL `/info` 这个 endpoint 当前是否被限流」，是**协议侧**的背压窗口。本文件报的是
// 「这台设备当前有没有网」，是**设备侧**的链路状态。两者输入不同、消费方不同、生命周期不同，
// 没有重叠职责——真断网时 transport 层连 429 都收不到。
//
// 🔒 判据⑥（ADR-0126 决策 2）登记结论：`@react-native-community/netinfo@12.0.1` 属**①态**
// ——「在矩阵内且版本对齐 ⇒ 直接过，无需举证」。证据：Expo SDK 57.0.21 的
// `node_modules/expo/bundledNativeModules.json` 收录 `"@react-native-community/netinfo": "12.0.1"`，
// 与 `apps/mobile/package.json` 实装版本逐字相同。故**不需要** `expo.install.exclude` 条目，也
// 不需要 `dependency-admissions.jsonc` 条目（该登记表是②③态的载体，且 SIGLA-627 尚未落地）。
// 票面「补齐三态登记」的前提在此处不成立——按 ADR-0126 自己的方法论纪律（「开票时的现状描述
// 一律当假设，不当事实」）记在这里，别在后续票里再查一遍。
//
// 🔴 本文件是 netinfo 在本仓的**第一个消费方**（SIGLA-672 记录过「已装、零消费方」）。
import NetInfo, { type NetInfoState } from "@react-native-community/netinfo";
import { onlineManager, type QueryClient } from "@tanstack/react-query";

import { ensureMobileReachability } from "../realtime/netInfoReachability";

/**
 * netinfo 的连通性 → React Query 的 online 布尔。
 *
 * 与官方片段 `setOnline(!!state.isConnected)` 的**唯一**出入：`isConnected` 为 `null`（尚未
 * 判定）时按**在线**处理，而不是 `!!null === false` 的离线。理由是失败方向不对称——判错成
 * 「在线」只是照旧发请求（= 接线之前的行为），判错成「离线」会让整个 App 一个请求都不发、
 * 而且**没有任何自愈信号**（`networkMode: "online"` 下所有读都停在 `fetchStatus: "paused"`）。
 *
 * 🔴 **刻意不看 `isInternetReachable`**：netinfo 的默认 `reachabilityUrl` 是
 * `https://clients3.google.com/generate_204`（见 `src/internal/defaultConfiguration.ts`），在中国大陆
 * 不可达。拿它当离线判据 = 对一整片用户**永久**判离线、整个 App 不发请求。官方 TanStack 片段
 * 同样只取 `isConnected`。
 */
function isOnlineFromNetInfo(state: NetInfoState): boolean {
  return state.isConnected !== false;
}

/**
 * 把 netinfo 桥进 React Query 的 `onlineManager`。
 *
 * 与 `configureQueryAppFocus` 同型：走 `onlineManager.setEventListener`（自带「换监听先清旧的」，
 * Fast Refresh 下不叠监听），不做 `Platform.OS !== "web"` 分流（本壳没有 web target）。
 *
 * 须在第一个 hook 订阅前调用：netinfo 订阅后会**异步**回放一次当前状态，越早接越早收敛。
 *
 * ⚠️ `_queryClient` 形参**从不使用**——`onlineManager` 是进程级单例，接线与哪个 client 无关。
 * 保留它只为与 `configureQueryAppFocus(queryClient)` 签名对称（壳的 bootstrap 段落里两行并排，
 * 一行收 client 一行不收会读成「这两件事不同型」）。要删得两处一起删。
 */
export function configureQueryOnlineStatus(_queryClient: QueryClient): void {
  onlineManager.setEventListener((setOnline) => {
    // `NetInfo.configure` 会重建全局 state、让已挂的监听静默失效：先配好可达性探测再订阅。
    // 本文件不读 `isInternetReachable`，但与 `mobileOnlineSignal` 共用同一个 netinfo 全局 state。
    ensureMobileReachability();
    return NetInfo.addEventListener((state) => {
      setOnline(isOnlineFromNetInfo(state));
    });
  });
}
