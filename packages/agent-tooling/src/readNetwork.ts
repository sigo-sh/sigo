import type { ToolNetwork } from "./toolFacts";

/**
 * venue 读 tool 的网络（spec `docs/bot/tool-architecture.md` §6「网络」，大佬 2026-10-30 裁决）：bot 有 active 委托授权 →
 * 委托的网络（读写同网）；没有 → 部署 Worker 的网络（staging 读 testnet、生产读 mainnet）。不是模型入参。
 */
export function resolveReadNetwork(input: {
  readonly delegationNetwork: ToolNetwork | null;
  readonly deploymentNetwork: ToolNetwork;
}): ToolNetwork {
  return input.delegationNetwork ?? input.deploymentNetwork;
}
