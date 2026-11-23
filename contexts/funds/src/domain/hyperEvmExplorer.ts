import type { Network } from "@sigla/shared-kernel";

/**
 * HyperEVM 区块浏览器：mainnet 取 HL 官方工具页列出的 Etherscan 系
 * （https://hyperliquid.gitbook.io/hyperliquid-docs/builder-tools/hyperevm-tools）。官方没有列 testnet 浏览器，
 * 实测候选（testnet.hyperevmscan.io / testnet.purrsec.com）均不可用 ⇒ testnet 不给链接，不编造地址。
 * 充值来源链与提现目标链共用。
 */
export const HYPEREVM_EXPLORER_URL: Record<Network, string | null> = {
  mainnet: "https://hyperevmscan.io",
  testnet: null,
};
