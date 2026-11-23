/**
 * HyperEvmWithdrawalGateReader — 读 HyperEVM 提现提交前闸的三个值（ADR-0159 决策 9）。
 *
 * `eth_call`（latest）读 `CoreDepositWallet.paused()`、原生 USDC `paused()`、USDC `isBlacklisted(recipient)`：
 * 这三处是 system tx `transfer(recipient, amount)` 会 revert 的全部可预知原因（spike FINDINGS 结论 8、11）。
 * 只负责读，闸开关的判定在 domain `hyperEvmWithdrawalGateBlock`；读不到（RPC 失败 / 返回非布尔）直接抛，
 * 由调用方按「读不到 = 关着」处理。
 */
import { createPublicClient, http, parseAbi } from "viem";

import type { Address } from "@sigla/shared-kernel";

import type { HyperEvmWithdrawalGateReading } from "../../domain/withdraw/hyperEvmWithdrawalGate";

/** CoreDepositWallet 与 Circle FiatToken 共有的 `paused()`，以及 FiatToken 的黑名单读口。 */
export const HYPEREVM_WITHDRAWAL_GATE_ABI = parseAbi([
  "function paused() view returns (bool)",
  "function isBlacklisted(address account) view returns (bool)",
]);

/** 读链的最小端口（生产实现为 viem 公共 RPC client；单测注入假实现）。 */
export interface HyperEvmWithdrawalGateClient {
  readContract(args: {
    address: Address;
    abi: typeof HYPEREVM_WITHDRAWAL_GATE_ABI;
    functionName: "paused";
  }): Promise<unknown>;
  readContract(args: {
    address: Address;
    abi: typeof HYPEREVM_WITHDRAWAL_GATE_ABI;
    functionName: "isBlacklisted";
    args: readonly [Address];
  }): Promise<unknown>;
}

/** 壳注入的 HyperEVM 链配置（结构上即 shared-kernel `NetworkConfig`）。 */
export interface HyperEvmWithdrawalGateChainConfig {
  getHyperEvmRpcUrl(): string;
  getCoreDepositWalletAddress(): Address;
  getHyperEvmUsdcAddress(): Address;
}

function requireBoolean(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") {
    throw new Error(`HyperEvmWithdrawalGateReader: ${label} returned non-boolean data`);
  }
  return value;
}

export async function readHyperEvmWithdrawalGate(
  client: HyperEvmWithdrawalGateClient,
  targets: { readonly coreDepositWallet: Address; readonly usdc: Address },
  recipient: Address,
): Promise<HyperEvmWithdrawalGateReading> {
  const [coreDepositWalletPaused, usdcPaused, recipientBlacklisted] = await Promise.all([
    client.readContract({
      address: targets.coreDepositWallet,
      abi: HYPEREVM_WITHDRAWAL_GATE_ABI,
      functionName: "paused",
    }),
    client.readContract({
      address: targets.usdc,
      abi: HYPEREVM_WITHDRAWAL_GATE_ABI,
      functionName: "paused",
    }),
    client.readContract({
      address: targets.usdc,
      abi: HYPEREVM_WITHDRAWAL_GATE_ABI,
      functionName: "isBlacklisted",
      args: [recipient],
    }),
  ]);
  return {
    coreDepositWalletPaused: requireBoolean(coreDepositWalletPaused, "CoreDepositWallet.paused"),
    usdcPaused: requireBoolean(usdcPaused, "USDC.paused"),
    recipientBlacklisted: requireBoolean(recipientBlacklisted, "USDC.isBlacklisted"),
  };
}

/** 按链配置现取 RPC 与合约地址读闸（网络切换后不读旧链）。 */
export function readHyperEvmWithdrawalGateFor(
  chain: HyperEvmWithdrawalGateChainConfig,
  recipient: Address,
): Promise<HyperEvmWithdrawalGateReading> {
  return readHyperEvmWithdrawalGate(
    createPublicClient({ transport: http(chain.getHyperEvmRpcUrl()) }),
    {
      coreDepositWallet: chain.getCoreDepositWalletAddress(),
      usdc: chain.getHyperEvmUsdcAddress(),
    },
    recipient,
  );
}
