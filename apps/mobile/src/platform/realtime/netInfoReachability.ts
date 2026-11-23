/**
 * netinfo 可达性探测的全局配置（ADR-0324 决定 6）。
 *
 * netinfo 的 `isInternetReachable` 由 `reachabilityUrl` 的探测结果驱动，**库默认指
 * `clients3.google.com/generate_204`**（中国大陆不可达 ⇒ 永久判离线）。本壳把探测目标改指自家
 * API 的 `/version`。
 *
 * ⚠️ `NetInfo.configure` 是全局的，且会 tearDown 全局 state 后重建——**已挂在旧 state 上的监听
 * 会静默失效**。故本壳每个 netinfo 消费方在 `NetInfo.addEventListener` 之前显式调用
 * {@link ensureMobileReachability}（`mobileOnlineSignal` / `queryOnlineStatus`）：谁先订阅谁先配，顺序由
 * 调用点保证，不靠模块的 import 次序。
 */
import NetInfo from "@react-native-community/netinfo";

import { siglaApiOrigin } from "../api/siglaOrigins";

/** 可达性探测走自家 API 的 `/version`：`apps/server` 的公开只读端点（200 / `no-store`，无需鉴权）。 */
const REACHABILITY_PATH = "/version";

let configured = false;

/**
 * 把 netinfo 的可达性探测指到当前 HL 网络对应的第一方 API。
 *
 * `reachabilityTest` 用 `response.ok`：`/version` 正常即 200；超时、5xx、DNS / 连接失败都按不可达。
 * `reachabilityMethod` 必须写 `GET`——库默认 HEAD，而 `/version` 只收 GET（HEAD 回 405 ⇒ 永远不可达）。
 * 请求超时（15s）与探测间隔（可达 60s / 不可达 5s）**不覆盖**，取库默认。
 */
export function configureMobileReachability(apiOrigin: string = siglaApiOrigin()): void {
  NetInfo.configure({
    reachabilityUrl: `${apiOrigin}${REACHABILITY_PATH}`,
    reachabilityMethod: "GET",
    reachabilityTest: (response) => Promise.resolve(response.ok),
  });
  configured = true;
}

/** 尚未配置过则配置一次；每个 netinfo 消费方在 `addEventListener` 之前调用。 */
export function ensureMobileReachability(): void {
  if (!configured) configureMobileReachability();
}
