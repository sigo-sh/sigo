import type { Network } from "@sigla/shared-kernel";

/**
 * Arbitrum 区块浏览器（Arbitrum One / Arbitrum Sepolia，对齐 viem chain 定义的 blockExplorers）。
 * 充值来源链与提现目标链共用。
 */
export const ARBITRUM_EXPLORER_URL: Record<Network, string> = {
  mainnet: "https://arbiscan.io",
  testnet: "https://sepolia.arbiscan.io",
};
