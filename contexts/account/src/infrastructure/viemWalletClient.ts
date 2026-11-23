/**
 * viemWalletClient — 把 EIP-1193 provider 适配成**中性**的裸 viem `WalletClient`（infra ACL）。
 *
 * 与同目录 `createViemAgentWallet` 的分工（**别混**）：
 * - `createViemAgentWallet` → `SigningWallet`，**HL 语义**（agent wallet 概念 + nktkas 契约）。
 * - 本出口 → 裸 `WalletClient`，**不认识任何 venue**：谁拿去喂哪家 SDK 是调用方的事。
 *   account 只负责「provider → 可签名 client」这段构造知识（它本就独占在此），
 *   venue 协议知识留在各自 context（ADR-0013 的对称：HL 是 account 的领域、Polymarket 是 prediction 的领域）。
 *
 * chain 由**调用方**给——写死链就不中性了。React-free。
 */
import { createWalletClient, custom, type Chain, type WalletClient } from "viem";

import type { Address } from "@sigla/shared-kernel";

import type { Eip1193RequestProvider } from "./viemAgentWallet";

export interface ViemWalletClientOptions {
  /** 目标链（调用方给：viem 的 `polygon` / `arbitrum` / …）。 */
  readonly chain: Chain;
}

/**
 * 用地址 + EIP-1193 provider 构造一个裸 viem `WalletClient`。
 * 签名走 provider（签名器本体）。
 */
export function createViemWalletClient(
  provider: Eip1193RequestProvider,
  address: Address,
  options: ViemWalletClientOptions,
): WalletClient {
  return createWalletClient({
    account: address,
    chain: options.chain,
    transport: custom(provider),
  });
}
