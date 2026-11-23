import { encodeFunctionData, erc20Abi, parseAbi, toHex } from "viem";

import type { SessionWallet } from "@sigla/account";
import { ensureWalletChain, sendEvmTransaction } from "@sigla/account/server";
import type { Address } from "@sigla/shared-kernel";

import { traceDepositBroadcast } from "../application/depositSpan";
import {
  normalizeCoreEvmTransferAmount,
  toEvmTransferUnits,
  type CoreEvmTransferAsset,
} from "../domain/CoreEvmTransferAsset";
import type { DepositFlowSigningStep } from "../domain/deposit-flow/DepositFlow";
import { WithdrawWriteError } from "../domain/withdraw/WithdrawError";
import type { HyperEvmReaderClient } from "./HyperEvmReader";
import { dispatchWithdrawWrite } from "./withdraw/withdrawDispatch";

export { validateCoreEvmGas } from "../domain/CoreEvmTransferAsset";
export type { CoreEvmGasValidation } from "../domain/CoreEvmTransferAsset";

export interface CoreEvmSendAssetExchange {
  sendAsset(params: {
    destination: Address;
    sourceDex: "spot";
    destinationDex: "spot";
    token: string;
    amount: string;
    fromSubAccount: "";
  }): Promise<unknown>;
}

export interface EvmToCoreTransaction {
  readonly to: Address;
  readonly value: bigint;
  readonly data: `0x${string}` | undefined;
}

/**
 * Circle CoreDepositWallet：`destinationDex` 取 `type(uint32).max` = Core Spot（与 Core→EVM 侧
 * `sourceDex: "spot"` 对称，到账确认读的也是 spot 余额）。
 * https://github.com/circlefin/hyperevm-circle-contracts/blob/master/src/CoreDepositWallet.sol
 */
const coreDepositWalletAbi = parseAbi(["function deposit(uint256 amount, uint32 destinationDex)"]);
export const CORE_SPOT_DEX_ID = 4_294_967_295;

/**
 * Core→EVM：master 签 `sendAsset` 把 HyperCore spot 的资产发到该资产的 system address，返回实际提交的
 * （已规范化的）金额。
 *
 * 失败一律标注落地口径（ADR-0159 决策 7，与 `WithdrawExecutor` 同一套 `dispatchWithdrawWrite` 判据）：
 * 金额不合法在签名前即 `preDispatch`；钱包拒签 / 签名失败 `preDispatch`；HL 结构化拒绝或 429 `rejected`；
 * 其余在途失败 `ambiguous`（钱可能已出账，由调用方交给账本核实）。
 */
export async function executeCoreToEvm(
  exchange: CoreEvmSendAssetExchange,
  asset: CoreEvmTransferAsset,
  amount: string,
): Promise<string> {
  let normalizedAmount: string;
  try {
    normalizedAmount = normalizeCoreEvmTransferAmount(asset, amount);
  } catch (error) {
    throw new WithdrawWriteError("preDispatch", "Core→EVM amount is not transferable", {
      cause: error,
    });
  }
  await dispatchWithdrawWrite(() =>
    exchange.sendAsset({
      destination: asset.systemAddress,
      sourceDex: "spot",
      destinationDex: "spot",
      token: asset.hyperliquidToken,
      amount: normalizedAmount,
      fromSubAccount: "",
    }),
  );
  return normalizedAmount;
}

export function buildEvmToCoreTransaction(
  asset: CoreEvmTransferAsset,
  amount: string,
): EvmToCoreTransaction {
  const amountUnits = toEvmTransferUnits(asset, amount);
  if (asset.kind === "native") {
    return { to: asset.systemAddress, value: amountUnits, data: undefined };
  }
  if (asset.kind === "coreDepositWallet") {
    // CoreDepositWallet 不是 ERC-20，禁止直接 `transfer`；须先 approve 原生 USDC 再 `deposit`。
    return {
      to: requireCoreDepositWallet(asset),
      value: 0n,
      data: encodeFunctionData({
        abi: coreDepositWalletAbi,
        functionName: "deposit",
        args: [amountUnits, CORE_SPOT_DEX_ID],
      }),
    };
  }
  return {
    to: requireEvmContract(asset),
    value: 0n,
    data: encodeFunctionData({
      abi: erc20Abi,
      functionName: "transfer",
      args: [asset.systemAddress, amountUnits],
    }),
  };
}

/** `coreDepositWallet` kind 的前置 approve：只批本笔精确额度（同 ADR-0145 决策 5，禁止无限授权）。 */
export function buildCoreDepositWalletApproval(
  asset: CoreEvmTransferAsset,
  amount: string,
): EvmToCoreTransaction {
  return {
    to: requireEvmContract(asset),
    value: 0n,
    data: encodeFunctionData({
      abi: erc20Abi,
      functionName: "approve",
      args: [requireCoreDepositWallet(asset), toEvmTransferUnits(asset, amount)],
    }),
  };
}

/** 当前 allowance 不足以覆盖本笔时为 true；非 `coreDepositWallet` kind 恒 false。 */
export async function needsCoreDepositWalletApproval(
  client: HyperEvmReaderClient,
  owner: Address,
  asset: CoreEvmTransferAsset,
  amount: string,
): Promise<boolean> {
  if (asset.kind !== "coreDepositWallet") return false;
  const allowance = await client.readContract({
    address: requireEvmContract(asset),
    abi: erc20Abi,
    functionName: "allowance",
    args: [owner, requireCoreDepositWallet(asset)],
  });
  if (typeof allowance !== "bigint") {
    throw new Error("CoreEvmTransferExecutor: allowance returned non-bigint data");
  }
  return allowance < toEvmTransferUnits(asset, amount);
}

function requireEvmContract(asset: CoreEvmTransferAsset): Address {
  if (asset.evmContractAddress === null) {
    throw new Error("CoreEvmTransferExecutor: ERC-20 contract is missing");
  }
  return asset.evmContractAddress;
}

function requireCoreDepositWallet(asset: CoreEvmTransferAsset): Address {
  if (asset.coreDepositWalletAddress === null) {
    throw new Error("CoreEvmTransferExecutor: CoreDepositWallet is missing");
  }
  return asset.coreDepositWalletAddress;
}

async function sendEvmToCoreTransaction(
  wallet: SessionWallet,
  chainId: number,
  transaction: EvmToCoreTransaction,
): Promise<`0x${string}`> {
  const provider = await wallet.getEthereumProvider();
  // 每一笔（approve / deposit）发送前各自回读 eth_chainId 断言，两笔之间链变了第二笔被拦下。
  const result = await sendEvmTransaction({
    provider,
    chainId,
    tx: {
      from: wallet.address,
      to: transaction.to,
      ...(transaction.value > 0n ? { value: toHex(transaction.value) } : {}),
      ...(transaction.data === undefined ? {} : { data: transaction.data }),
    },
  });
  if (typeof result !== "string" || !result.startsWith("0x")) {
    throw new Error("CoreEvmTransferExecutor: provider returned a non-hex transaction hash");
  }
  return result as `0x${string}`;
}

export interface EvmToCoreExecutionHooks {
  /**
   * 两签路径的步骤切换：`approve` 在请求 approve 签名前、`deposit` 在 approve 上链后请求 deposit
   * 签名前各报一次；allowance 已够的单签路径不报（ADR-0158 决策 3）。
   */
  readonly onSigningStep?: (step: DepositFlowSigningStep) => void;
}

/**
 * 返回最终 EVM→Core 交易（`deposit` / `transfer` / native 转账）的 hash，供调用方等 receipt。
 * `coreDepositWallet` kind 在 allowance 不足时先发 approve 并等其上链成功——否则钱包对
 * `deposit` 估 gas 必 revert。
 */
export async function executeEvmToCore(
  wallet: SessionWallet,
  hyperEvmChainId: number,
  asset: CoreEvmTransferAsset,
  amount: string,
  reader: HyperEvmReaderClient,
  hooks: EvmToCoreExecutionHooks = {},
): Promise<`0x${string}`> {
  // HyperEVM 入金（approve + 入金两笔）整体是一次 `funding.deposit.submit`（SIG-60）。
  return traceDepositBroadcast(() =>
    broadcastEvmToCore(wallet, hyperEvmChainId, asset, amount, reader, hooks),
  );
}

async function broadcastEvmToCore(
  wallet: SessionWallet,
  hyperEvmChainId: number,
  asset: CoreEvmTransferAsset,
  amount: string,
  reader: HyperEvmReaderClient,
  hooks: EvmToCoreExecutionHooks,
): Promise<`0x${string}`> {
  await ensureWalletChain(wallet, hyperEvmChainId);
  if (await needsCoreDepositWalletApproval(reader, wallet.address, asset, amount)) {
    hooks.onSigningStep?.("approve");
    const approvalHash = await sendEvmToCoreTransaction(
      wallet,
      hyperEvmChainId,
      buildCoreDepositWalletApproval(asset, amount),
    );
    const approval = await reader.waitForTransactionReceipt({ hash: approvalHash });
    if (approval.status !== "success") {
      throw new Error("CoreEvmTransferExecutor: USDC approval reverted");
    }
    hooks.onSigningStep?.("deposit");
  }
  return sendEvmToCoreTransaction(
    wallet,
    hyperEvmChainId,
    buildEvmToCoreTransaction(asset, amount),
  );
}
