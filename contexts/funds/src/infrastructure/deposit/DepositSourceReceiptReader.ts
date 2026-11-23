/**
 * DepositSourceReceiptReader — 读 Deposit Flow 来源链 tx 的 receipt（ADR-0158 决策 4）。
 *
 * `crediting` 期间若来源 tx 回滚，资金根本没出钱包，HL 账本永远不会出现入账；不读 receipt 的话
 * Flow 会在 `slow` 里永远等下去。按来源网络选 RPC（Arbitrum / HyperEVM），RPC 地址由壳注入的
 * 链配置决定（结构上即 shared-kernel `NetworkConfig`），每次调用现取——网络切换后不读旧链。
 */
import { createPublicClient, http } from "viem";

import type { DepositFlowSourceNetwork } from "../../domain/deposit-flow/DepositFlow";

export interface DepositSourceChainConfig {
  /** Arbitrum RPC。 */
  getRpcUrl(): string;
  getHyperEvmRpcUrl(): string;
}

export type DepositSourceReceiptStatus = "success" | "reverted";

export class DepositSourceReceiptReader {
  private readonly chains: DepositSourceChainConfig;

  constructor(chains: DepositSourceChainConfig) {
    this.chains = chains;
  }

  /**
   * 等 receipt 出块，不设超时（viem `timeout: 0`）：拥堵时 tx 可能远超 viem 默认 180s 才上链，
   * 若超时放弃，之后回滚的 tx 会让 Flow 永远停在 `slow`。RPC 失败时 reject，由调用方只记一笔。
   */
  async wait(
    sourceNetwork: DepositFlowSourceNetwork,
    txHash: `0x${string}`,
  ): Promise<DepositSourceReceiptStatus> {
    const rpcUrl =
      sourceNetwork === "hyperevm" ? this.chains.getHyperEvmRpcUrl() : this.chains.getRpcUrl();
    const client = createPublicClient({ transport: http(rpcUrl) });
    const receipt = await client.waitForTransactionReceipt({ hash: txHash, timeout: 0 });
    return receipt.status;
  }
}
