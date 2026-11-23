import type { ApiConfig, Network, NetworkConfig, TransactionExpiry } from "@sigla/shared-kernel";

import { useRuntime } from "./runtimeRegistryContext";
import { createRuntimeSlot } from "./runtimeSlot";

/**
 * 平台运行时 —— 页面（进程）生命周期常量的那几样平台依赖（ADR-0323 §3）。
 *
 * 壳在 boot 建唯一实例（`apps/{web,mobile}/src/boot/platformRuntime.ts`），装配根
 * `bindRuntime(platformRuntimeSlot, …)`；context `headless/` 一律经 `usePlatformRuntime()` 读，
 * 不再直接 import shared-kernel 的模块级单例。
 *
 * 对 `@sigla/shared-kernel` 只 `import type`：本包不持、也不构造任何平台实例（实例归壳）。
 * package.json 仍把它列进 dependencies，因为这些类型出现在本包的公开签名里。
 * `numberFormatConfig` 刻意不进来（显示偏好，留作模块级环境态，ADR-0323 §3）。
 */
export interface PlatformRuntime {
  readonly network: NetworkConfig;
  readonly transactionExpiry: TransactionExpiry;
  /** 第一方 API 面（`/api/*`）的 origin（ADR-0083 D8）；未注入 = 同源。 */
  readonly api: ApiConfig;
}

export const platformRuntimeSlot = createRuntimeSlot<PlatformRuntime>("platform");

/** 读壳绑定的平台运行时；未绑定即抛 registry 的「未注入」错误。 */
export function usePlatformRuntime(): PlatformRuntime {
  return useRuntime(platformRuntimeSlot);
}

/**
 * 当前 HL 网络。网络是页面生命周期常量（切网 = 整页 reload，ADR-0019），一次挂载内不变，
 * 故直接读值、不订阅。只要网络字面量的调用方用它；要 `NetworkConfig` 本体（喂 repository /
 * 读 endpoint）的仍走 `usePlatformRuntime().network`。
 */
export function useCurrentNetwork(): Network {
  return usePlatformRuntime().network.getCurrentNetwork();
}
