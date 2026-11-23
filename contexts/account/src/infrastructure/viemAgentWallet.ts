/**
 * viemAgentWallet — 把 agent 钱包的 EIP-1193 provider 适配成 nktkas `AbstractWallet`（infra ACL）。
 *
 * 从 P0 apps/web `PerpsWriteTracer` 下沉到 account：account 是签名身份的归属 context，
 * 「provider → 可签名 wallet」的适配应在此处，不散落到 app。React-free。
 */
import { createWalletClient, custom } from "viem";

import type { Address, SigningWallet } from "@sigla/shared-kernel";

/**
 * 本适配器需要的最小 EIP-1193 能力面：只用 `request`（viem `custom()` 运行时亦然）。
 * 刻意不要求 `on`/`removeListener` 事件面——部分 provider 只实现 request；
 * 结构性入参让 web（完整 EIP-1193 provider）与 mobile 共用同一 seam。
 */
export interface Eip1193RequestProvider {
  request(args: { method: string; params?: readonly unknown[] | object }): Promise<unknown>;
}

export interface ViemAgentWalletOptions {
  readonly chainId: number;
  switchChain(chainId: number): Promise<void>;
}

async function ensureChain(
  provider: Eip1193RequestProvider,
  options: ViemAgentWalletOptions,
): Promise<void> {
  try {
    await options.switchChain(options.chainId);
  } catch {
    await provider.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: `0x${options.chainId.toString(16)}` }],
    });
  }
}

/**
 * 用 agent 地址 + EIP-1193 provider 构造 viem WalletClient 作 HL agent 签名者。
 * viem WalletClient 是 nktkas 文档支持的 wallet；signTypedData 走 provider。
 */
export function createViemAgentWallet(
  provider: Eip1193RequestProvider,
  agentAddress: Address,
  options: ViemAgentWalletOptions,
): SigningWallet {
  const wallet = createWalletClient({
    account: agentAddress,
    transport: custom(provider),
  });
  return {
    async signTypedData(params): Promise<`0x${string}`> {
      await ensureChain(provider, options);
      return wallet.signTypedData(params);
    },
    getAddresses(): Promise<`0x${string}`[]> {
      return Promise.resolve([agentAddress]);
    },
    getChainId(): Promise<number> {
      return Promise.resolve(options.chainId);
    },
  };
}
