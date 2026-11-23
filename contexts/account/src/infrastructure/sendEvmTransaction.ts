/**
 * sendEvmTransaction — EVM 交易发送的唯一端口（SIGLA-1398 包 F）。
 *
 * 钱包与 dApp 的链状态可能不同步（外部钱包用户中途手动切链、内嵌钱包 provider 停在别的链）。
 * 发送前**回读 `eth_chainId`** 并断言等于目标链，不等就抛 `ChainSwitchError`（⇒ 调用方按
 * `preDispatch` 处理：确定没发出去）；tx 参数同时带 `chainId`（hex），让钱包也能拒绝跨链。
 *
 * 外部与内嵌钱包一视同仁，不按 custody 跳过断言；多笔发送（approve → deposit）每一笔各自断言一次。
 * React-free。
 */
import { toHex } from "viem";

import type { EthereumProviderLike } from "../application/authPorts";
import { ChainSwitchError } from "../domain/walletError";

export interface EvmTransactionRequest {
  readonly from: `0x${string}`;
  readonly to: `0x${string}`;
  readonly data?: `0x${string}`;
  readonly value?: `0x${string}`;
  readonly [key: string]: unknown;
}

export interface SendEvmTransactionParams {
  readonly provider: EthereumProviderLike;
  readonly chainId: number;
  readonly tx: EvmTransactionRequest;
}

/** 读回 provider 当前链并断言等于 `chainId`；不等 / 读不到一律 `ChainSwitchError`。 */
export async function assertProviderChain(
  provider: EthereumProviderLike,
  chainId: number,
): Promise<void> {
  let reported: unknown;
  try {
    reported = await provider.request({ method: "eth_chainId" });
  } catch (error) {
    throw new ChainSwitchError(chainId, { cause: error });
  }
  const actual =
    typeof reported === "string" && /^0x[0-9a-fA-F]+$/.test(reported)
      ? Number.parseInt(reported, 16)
      : typeof reported === "number"
        ? reported
        : null;
  if (actual !== chainId) {
    throw new ChainSwitchError(chainId, {
      cause: new Error(`Wallet is on chain ${String(reported)}, expected ${chainId}`),
    });
  }
}

export async function sendEvmTransaction({
  provider,
  chainId,
  tx,
}: SendEvmTransactionParams): Promise<unknown> {
  await assertProviderChain(provider, chainId);
  return provider.request({
    method: "eth_sendTransaction",
    params: [{ ...tx, chainId: toHex(chainId) }],
  });
}
