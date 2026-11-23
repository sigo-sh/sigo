import type { Network } from "@sigla/shared-kernel";

import type {
  ExecutionTargetRuntime,
  OwnerSessionRef,
} from "../../infrastructure/client/executionTargetRuntime";

/** 所有者级 queryKey 前缀（网络 / origin / 钱包 / user；token 禁止进 key）。与 bot 的 `ownerKey` 同口径。 */
export function ownerKey(
  runtime: ExecutionTargetRuntime,
  network: Network,
  session: OwnerSessionRef | null | undefined,
) {
  return [network, runtime.botOrigin(), session?.walletAddress, session?.userId];
}
