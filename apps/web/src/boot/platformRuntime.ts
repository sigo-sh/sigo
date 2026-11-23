import { bindRuntime, platformRuntimeSlot, type PlatformRuntime } from "@sigla/runtime-registry";
import {
  ApiConfig,
  createTransactionExpiry,
  NetworkConfig,
  type StorageLike,
} from "@sigla/shared-kernel";

import { apiBaseUrl } from "@/platform/shell/env";

/**
 * 本壳唯一的平台运行时（ADR-0323 §3）。壳拥有实例：壳内非 React 代码直接 import 本模块，
 * context `headless/` 经 `usePlatformRuntime()` 读装配根绑进 registry 的同一个对象。
 *
 * 网络持久化在 `localStorage`（DEV 切网走设置页 → 整页 reload，ADR-0019）；部署产物在 `AppRoot`
 * 按构建期网络 `lockNetwork`。非浏览器环境（无 `localStorage`）退化为不持久化。
 *
 * 第一方 API origin = 构建期常量 `apiBaseUrl`（ADR-0083 D8），出生即定；未配 = 同源。
 */
export const platformRuntime: PlatformRuntime = {
  network: new NetworkConfig(resolveBrowserStorage()),
  transactionExpiry: createTransactionExpiry(),
  api: new ApiConfig(apiBaseUrl),
};

/** 装配根用：把 `platformRuntime` 绑到 `platformRuntimeSlot`。 */
export function bindPlatformRuntime() {
  return bindRuntime(platformRuntimeSlot, platformRuntime);
}

function resolveBrowserStorage(): StorageLike | null {
  const g = globalThis as { localStorage?: StorageLike };
  return g.localStorage ?? null;
}
