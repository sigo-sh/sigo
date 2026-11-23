import type { Network } from "@sigla/shared-kernel";

export function getFundingNetworkChainLabel(network: Network): string {
  return network === "mainnet" ? "Arbitrum One" : "Arbitrum Sepolia";
}

/** 资金链路确认标题使用的用户侧链名。 */
export function getFundingNetworkTitleChainLabel(network: Network): string {
  return network === "mainnet" ? "Arbitrum" : "Arbitrum Sepolia";
}
