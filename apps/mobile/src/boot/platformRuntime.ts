import { bindRuntime, platformRuntimeSlot, type PlatformRuntime } from "@sigla/runtime-registry";
import { ApiConfig, createTransactionExpiry, NetworkConfig } from "@sigla/shared-kernel";

import { parseHlNetwork } from "../platform/network/hlNetwork";

/**
 * 本壳唯一的平台运行时（ADR-0323 §3）。壳拥有实例：壳内非 React 代码直接 import 本模块，
 * context `headless/` 经 `usePlatformRuntime()` 读装配根绑进 registry 的同一个对象。
 *
 * 网络 = 构建期 env `EXPO_PUBLIC_HL_NETWORK`（一个网一个 App，ADR-0303；SIGLA-712）：实例出生即定网，
 * 未配 / 非法值在模块求值时抛（fail-fast，见 platform/network/hlNetwork.ts）。RN 无 `localStorage`
 * ⇒ storage=null，不持久化。🔴 必须直接写字面量 `process.env.EXPO_PUBLIC_HL_NETWORK`：Expo 只内联该形态。
 */
function createMobileNetwork(): NetworkConfig {
  const network = new NetworkConfig(null);
  network.switchNetwork(parseHlNetwork(process.env.EXPO_PUBLIC_HL_NETWORK));
  return network;
}

export const platformRuntime: PlatformRuntime = {
  network: createMobileNetwork(),
  transactionExpiry: createTransactionExpiry(),
  // 第一方 API origin 随网络 + 开发期覆盖而定（`platform/api/siglaOrigins`），那边又要读本模块的
  // network ⇒ 这里先建空实例，RootLayout 顶层 `configureApiBaseUrl()` 播种（早于任何请求）。
  api: new ApiConfig(),
};

/** 装配根用：把 `platformRuntime` 绑到 `platformRuntimeSlot`。 */
export function bindPlatformRuntime() {
  return bindRuntime(platformRuntimeSlot, platformRuntime);
}
