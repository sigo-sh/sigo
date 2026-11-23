// web 壳向 `@sigla/strategy` 注入的平台差异（SIGLA-1978）：strategy Worker origin、users 会话凭据读取与 401 收口（与 Bot 共用
// `platform/users/ownerSessionAccess`）。装配根（`AppRoot`）把它绑到 `strategyRuntimeSlot`。
import type { Network } from "@sigla/shared-kernel";
import type { StrategyRuntime } from "@sigla/strategy";

import { platformRuntime } from "@/boot/platformRuntime";

import { strategyBaseUrl } from "../shell/env";
import { readOwnerCredential, settleRejectedOwnerSession } from "../users/ownerSessionAccess";

// 与 server / bot 同环境绑定：strategy 经 service binding 找同环境的 server 校验 users 会话。
const STRATEGY_ORIGINS: Readonly<Record<Network, string>> = {
  testnet: "https://strategy.testnet.sigla.pro",
  mainnet: "https://strategy.sigla.pro",
};

/** 当前网络的 `apps/strategy` origin；dev 构建取 `SIGLA_DEV_BACKEND` 成组注入的那个（SIGLA-1843）。 */
export function webStrategyOrigin(): string {
  return strategyBaseUrl ?? STRATEGY_ORIGINS[platformRuntime.network.getCurrentNetwork()];
}

export const webStrategyRuntime: StrategyRuntime = {
  strategyOrigin: webStrategyOrigin,
  readOwnerCredential,
  settleRejectedSession: settleRejectedOwnerSession,
};
