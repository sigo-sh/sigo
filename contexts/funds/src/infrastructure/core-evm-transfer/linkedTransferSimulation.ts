/**
 * linkedTransferSimulation — 模拟 Spot→EVM 到账 system tx 调用的 linked contract `transfer(recipient, amount)`。
 *
 * HL Caveats：「There are no guarantees about what the `transfer` call does on the EVM」
 * （https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/hyperevm/hypercore-less-than-greater-than-hyperevm-transfers）；
 * system tx 的执行状态又观测不到（receipt / trace 都读不到）。唯一能落地的判定是以 system address 为 `from`、对
 * `latest` 状态 `eth_call` 同一笔调用：revert 会带原因原样返回（docs/spikes/hl-core-evm-transfer-system-tx/FINDINGS.md 结论 4、5）。
 *
 * 只对普通 linked ERC-20 用：USDC（CoreDepositWallet）有专门的提交前闸（ADR-0159 决策 9），HYPE 是原生转账、没有合约调用。
 * 结论是对 `latest` 的预测，不是事后证明：调用方把 `reverts` 当「会失败 / 可能失败」，不当「已失败」。
 */
import {
  BaseError,
  createPublicClient,
  encodeFunctionData,
  erc20Abi,
  ExecutionRevertedError,
  http,
  type Hex,
} from "viem";

import { asAddress, type Address } from "@sigla/shared-kernel";

import type { CoreEvmTransferFlowAsset } from "../../domain/core-evm-transfer-flow/CoreEvmTransferFlow";

/** 读链最小端口（viem `PublicClient.call` 的子集；单测注入假实现）。 */
export interface HyperEvmCallClient {
  call(args: { account: Address; to: Address; data: Hex }): Promise<unknown>;
}

export interface LinkedTransferCall {
  /** 资产 system address：system tx 的 `from`。 */
  readonly systemAddress: Address;
  readonly linkedContract: Address;
  readonly recipient: Address;
  /** EVM 单位。 */
  readonly units: bigint;
}

/** `clear` = 不会 revert；`reverts` = 会 revert。RPC 本身失败（网络 / 限流）照常抛，由调用方按读不到处理。 */
export type LinkedTransferSimulation = "clear" | "reverts";

export async function simulateLinkedTransfer(
  client: HyperEvmCallClient,
  call: LinkedTransferCall,
): Promise<LinkedTransferSimulation> {
  try {
    await client.call({
      account: call.systemAddress,
      to: call.linkedContract,
      data: encodeFunctionData({
        abi: erc20Abi,
        functionName: "transfer",
        args: [call.recipient, call.units],
      }),
    });
    return "clear";
  } catch (error) {
    if (isExecutionReverted(error)) return "reverts";
    throw error;
  }
}

/** viem 把 JSON-RPC `code 3` / 「execution reverted」归一成 `ExecutionRevertedError`，挂在 cause 链上。 */
function isExecutionReverted(error: unknown): boolean {
  if (error instanceof BaseError) {
    return error.walk((cause) => cause instanceof ExecutionRevertedError) !== null;
  }
  return error instanceof ExecutionRevertedError;
}

/** 生产实现：按当前 RPC 现建 viem client 模拟（网络切换后不打旧链）。 */
export function simulateLinkedTransferOn(
  rpcUrl: string,
  asset: CoreEvmTransferFlowAsset,
  recipient: Address,
  units: bigint,
): Promise<LinkedTransferSimulation> {
  if (asset.linkedContract === null) return Promise.resolve("clear");
  const client: HyperEvmCallClient = createPublicClient({ transport: http(rpcUrl) });
  return simulateLinkedTransfer(client, {
    systemAddress: asAddress(asset.systemAddress),
    linkedContract: asAddress(asset.linkedContract),
    recipient,
    units,
  });
}
