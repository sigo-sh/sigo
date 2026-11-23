/**
 * 金库 key 的 EIP-1193 共用件：master（`vaultMasterWallet`）与 agent（`vaultSessionWallet`）两种句柄都用。
 * 只做入参解析与链协商的如实模拟（金库签任意链域、无活动网络概念），不碰签名。React-free。
 */
import { numberToHex } from "viem";

import type { Address } from "@sigla/shared-kernel";
import type { TypedDataPayload } from "@sigla/wallet";

export function parseTypedDataParams(
  params: readonly unknown[] | object | undefined,
): TypedDataPayload {
  const raw: unknown = Array.isArray(params) ? (params as readonly unknown[])[1] : undefined;
  return (typeof raw === "string" ? JSON.parse(raw) : raw) as TypedDataPayload;
}

/** 金库 key 的链状态：provider 报告的当前链，切链即改写。 */
export interface VaultChainState {
  chainId: number;
}

/**
 * accounts / `eth_chainId` / 切链的如实模拟（金库签任意链域）。不是这几类请求 ⇒ `undefined`，交回调用方判。
 */
export function answerChainRequest(
  method: string,
  params: readonly unknown[] | object | undefined,
  address: Address,
  chain: VaultChainState,
): { readonly result: unknown } | undefined {
  if (method === "eth_accounts" || method === "eth_requestAccounts") return { result: [address] };
  if (method === "eth_chainId") return { result: numberToHex(chain.chainId) };
  if (method === "wallet_switchEthereumChain" || method === "wallet_addEthereumChain") {
    const target: unknown = Array.isArray(params) ? params[0] : undefined;
    const raw = (target as { chainId?: unknown } | undefined)?.chainId;
    if (typeof raw === "string") chain.chainId = Number.parseInt(raw, 16);
    return { result: null };
  }
  return undefined;
}
