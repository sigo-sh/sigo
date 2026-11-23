/**
 * usdtSwapConfig — USDT 兑换充值的 LI.FI 调用参数（SIGLA-879，ADR-0145 决策 5）。
 *
 * 参数逐项对齐 HL 官方 bundle（FINDINGS「USDT 兑换」）：Arbitrum One 42161 同链、Arbitrum USDT
 * （LI.FI 回 `USDT0`，地址不变）、slippage 0.005。唯二偏离：`integrator` 用 Sigla 自有 id（AC；代价是
 * LI.FI 对未注册 integrator 收 0.25% 固定费，已含在 quote 到手额里，见 FINDINGS「SIGLA-879 spike」），
 * 且 toToken 不写死——取自当前 USDC deposit route 的余额 token，保证 swap 产出正是 deposit 要花的币。
 * LI.FI 不支持 Arbitrum Sepolia ⇒ testnet 返回 null。
 * https://docs.li.fi/api-reference/get-a-quote-for-a-token-transfer
 */
import type { Address, Network } from "@sigla/shared-kernel";

export interface UsdtSwapConfig {
  readonly quoteUrl: string;
  readonly chainId: number;
  readonly usdtAddress: Address;
  /**
   * LI.FI Diamond（同链 swap 的执行 / approve 目标，spike 实测 `approvalAddress` 与 `transactionRequest.to`
   * 均为它）。quote 里的两者都必须**等于**此地址：approve 的 spender 与待签交易目标不随响应漂移。
   * https://docs.li.fi/introduction/lifi-architecture/smart-contract-addresses
   */
  readonly lifiDiamondAddress: Address;
  readonly usdtDecimals: number;
  readonly integrator: string;
  readonly slippage: string;
}

const MAINNET_USDT_SWAP: UsdtSwapConfig = Object.freeze({
  quoteUrl: "https://li.quest/v1/quote",
  chainId: 42161,
  usdtAddress: "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9",
  lifiDiamondAddress: "0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE",
  usdtDecimals: 6,
  integrator: "sigla",
  slippage: "0.005",
});

export function getUsdtSwapConfig(network: Network): UsdtSwapConfig | null {
  return network === "mainnet" ? MAINNET_USDT_SWAP : null;
}
