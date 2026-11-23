/**
 * mobile 的宿主网络在线信号（ADR-0324 决定 6），注入 kernel 的 HL 连接态（SIGLA-1086）。
 *
 * 判据 = netinfo 的 `isInternetReachable !== false` **且** AppState 不是 `background`：
 *
 * - 后台视作 offline：iOS 挂起后 WS 不一定当场收到 close，靠这里让连接态立刻转 `offline`，
 *   而不是等 keepAlive 超时（~20s）才发现。回前台时本信号先恢复 online，kernel 的连接态再走
 *   `reconnecting`，直到 socket 重连出首帧才转 `online`。
 * - 未知一律按**在线**处理（`isInternetReachable` 首帧前是 `null`、RN 启动早期 AppState 可能是
 *   `unknown`）：判错成离线会让整条 WS 的连接态常驻 `offline`，且没有任何自愈信号——与
 *   `platform/query/queryOnlineStatus.ts` 同一条失败方向不对称的理由。
 * - 只把 `background` 算离线，`inactive`（来电横幅 / 控制中心 / Face ID 这类短暂打断）不算：
 *   此时 App 仍可收发，撤连接只会白丢已有帧（与 `useIsAppInBackground` 的口径一致）。
 *
 * 🔴 netinfo 的 `isInternetReachable` 由 `reachabilityUrl` 的探测结果驱动，**库默认指
 * `clients3.google.com/generate_204`**（中国大陆不可达 ⇒ 永久判离线）。本壳把探测目标改指自家
 * API 的 `/version`（见 `netInfoReachability.ts`，首次订阅 netinfo 前显式配置）：判错成离线的后果不只
 * 影响连接态，SIG-67 之后还会停掉依赖新鲜度的下单预填。
 */
import { AppState } from "react-native";
import NetInfo, { type NetInfoState } from "@react-native-community/netinfo";

import type { OnlineSignal } from "@sigla/shared-kernel";

import { isDevForcedOffline, subscribeDevForcedOffline } from "./devChannelDrop";
import { ensureMobileReachability } from "./netInfoReachability";

/**
 * 建一个 netinfo × AppState 的在线信号。
 *
 * netinfo 的订阅**按需**挂在第一个 listener 上、最后一个 listener 退订时解掉：它是异步回放当前
 * 状态的，缓存值跨订阅保留，故 runtime 重建（HMR / 切网络）不会把已经知道的离线态打回未知。
 */
export function createMobileOnlineSignal(): OnlineSignal {
  const listeners = new Set<() => void>();
  // 首帧前未知 ⇒ 在线（见文件头的失败方向）。netinfo 事件到达后以它为准。
  let internetReachable: boolean | null = null;
  let unsubscribeNetInfo: (() => void) | undefined;
  let appStateSubscription: { remove: () => void } | undefined;
  let unsubscribeDevOffline: (() => void) | undefined;

  const getSnapshot = () =>
    !isDevForcedOffline() && internetReachable !== false && AppState.currentState !== "background";

  const emit = () => {
    for (const listener of listeners) listener();
  };

  const start = () => {
    // configure 会重建 netinfo 全局 state：必须先于本监听挂上。
    ensureMobileReachability();
    unsubscribeNetInfo = NetInfo.addEventListener((state: NetInfoState) => {
      if (state.isInternetReachable === internetReachable) return;
      internetReachable = state.isInternetReachable;
      emit();
    });
    appStateSubscription = AppState.addEventListener("change", emit);
    unsubscribeDevOffline = subscribeDevForcedOffline(emit);
  };

  const stop = () => {
    unsubscribeNetInfo?.();
    unsubscribeNetInfo = undefined;
    appStateSubscription?.remove();
    appStateSubscription = undefined;
    unsubscribeDevOffline?.();
    unsubscribeDevOffline = undefined;
  };

  return {
    getSnapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      if (listeners.size === 1) start();
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) stop();
      };
    },
  };
}

/** 壳单例：`MobileRuntimeProvider` 注入 `createHyperliquidRealtime` 的那一份。 */
export const mobileOnlineSignal: OnlineSignal = createMobileOnlineSignal();
