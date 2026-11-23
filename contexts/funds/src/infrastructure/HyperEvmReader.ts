import BigNumber from "bignumber.js";
import { createPublicClient, erc20Abi, http } from "viem";

import type { Address } from "@sigla/shared-kernel";

import type { CoreEvmTransferAsset } from "../domain/CoreEvmTransferAsset";
import {
  buildCoreDepositWalletApproval,
  buildEvmToCoreTransaction,
  needsCoreDepositWalletApproval,
} from "./CoreEvmTransferExecutor";

const HYPE_WEI_DECIMALS = 18;
/**
 * Multicall3 的跨链通用部署地址；HyperEVM testnet 已链上实测确认有代码（2026-10-11，
 * `eth_getCode` 非空）。`createHyperEvmReader` 不带 `chain` 配置，故显式传址而非依赖
 * viem 按 chain 默认解析。
 */
const MULTICALL3_ADDRESS: Address = "0xcA11bde05977b3631167028862bE2a173976CA11";
const CORE_TO_EVM_GAS_LIMIT = 200_000n;
/**
 * approve 未上链前 `deposit` 无法 estimateGas（transferFrom 必 revert），报价用固定上限兜底。
 * mainnet 实测 `deposit(amount, spot)` gasUsed 67,757（2026-10-02 链上样本），留约 2 倍余量。
 */
const CORE_DEPOSIT_WALLET_DEPOSIT_GAS_FALLBACK = 150_000n;

export interface HyperEvmReaderClient {
  getBalance(args: { address: Address }): Promise<bigint>;
  readContract(args: {
    address: Address;
    abi: typeof erc20Abi;
    functionName: "balanceOf";
    args: readonly [Address];
  }): Promise<unknown>;
  readContract(args: {
    address: Address;
    abi: typeof erc20Abi;
    functionName: "allowance";
    args: readonly [Address, Address];
  }): Promise<unknown>;
  multicall(args: {
    contracts: ReadonlyArray<{
      address: Address;
      abi: typeof erc20Abi;
      functionName: "balanceOf";
      args: readonly [Address];
    }>;
    multicallAddress: Address;
    allowFailure: true;
  }): Promise<ReadonlyArray<{ status: "success"; result: unknown } | { status: "failure" }>>;
  getGasPrice(): Promise<bigint>;
  estimateGas(args: {
    account: Address;
    to: Address;
    value: bigint;
    data: `0x${string}` | undefined;
  }): Promise<bigint>;
  waitForTransactionReceipt(args: {
    hash: `0x${string}`;
  }): Promise<{ readonly status: "success" | "reverted" }>;
}

export interface HyperEvmBalances {
  readonly token: BigNumber;
  readonly hype: BigNumber;
}

export interface HyperEvmGasQuote {
  readonly gasLimit: bigint;
  readonly gasPriceWei: bigint;
  readonly costHype: BigNumber;
}

export interface HyperEvmNetworkConfig {
  getHyperEvmRpcUrl(): string;
}

function fromUnits(units: bigint, decimals: number): BigNumber {
  return new BigNumber(units.toString()).shiftedBy(-decimals);
}

function gasQuote(gasLimit: bigint, gasPriceWei: bigint): HyperEvmGasQuote {
  return {
    gasLimit,
    gasPriceWei,
    costHype: fromUnits(gasLimit * gasPriceWei, HYPE_WEI_DECIMALS),
  };
}

export function createHyperEvmReader(network: HyperEvmNetworkConfig): HyperEvmReaderClient {
  return createPublicClient({ transport: http(network.getHyperEvmRpcUrl()) });
}

/**
 * 批量读多个资产的 EVM 侧余额（下拉估值用，SIGLA-1293）：native HYPE 只需一次 `getBalance`，
 * ERC-20（含 `coreDepositWallet` kind 挂的原生 USDC 合约）走 multicall3 合一次 `eth_call`。
 * 单项读失败不拖累整批，按 0 兜底（`allowFailure`）。按 tokenIndex 返回，未命中的
 * tokenIndex（缺合约地址）不进 Map——区别于「查过是 0」。
 */
export async function readHyperEvmBalancesBatch(
  client: HyperEvmReaderClient,
  owner: Address,
  assets: readonly CoreEvmTransferAsset[],
): Promise<ReadonlyMap<number, BigNumber>> {
  const hypeWei = await client.getBalance({ address: owner });
  const hype = fromUnits(hypeWei, HYPE_WEI_DECIMALS);
  const balances = new Map<number, BigNumber>();
  const erc20Assets: Array<{ asset: CoreEvmTransferAsset; address: Address }> = [];
  for (const asset of assets) {
    if (asset.kind === "native") {
      balances.set(asset.tokenIndex, hype);
    } else if (asset.evmContractAddress !== null) {
      erc20Assets.push({ asset, address: asset.evmContractAddress });
    }
  }
  if (erc20Assets.length > 0) {
    const results = await client.multicall({
      contracts: erc20Assets.map(({ address }) => ({
        address,
        abi: erc20Abi,
        functionName: "balanceOf" as const,
        args: [owner] as const,
      })),
      multicallAddress: MULTICALL3_ADDRESS,
      allowFailure: true,
    });
    erc20Assets.forEach(({ asset }, index) => {
      const entry = results[index];
      const units =
        entry?.status === "success" && typeof entry.result === "bigint" ? entry.result : 0n;
      balances.set(asset.tokenIndex, fromUnits(units, asset.evmWeiDecimals));
    });
  }
  return balances;
}

export async function readHyperEvmBalances(
  client: HyperEvmReaderClient,
  owner: Address,
  asset: CoreEvmTransferAsset,
): Promise<HyperEvmBalances> {
  const hypeWei = await client.getBalance({ address: owner });
  if (asset.kind === "native") {
    const hype = fromUnits(hypeWei, HYPE_WEI_DECIMALS);
    return { token: hype, hype };
  }
  if (asset.evmContractAddress === null) {
    throw new Error("HyperEvmReader: ERC-20 contract is missing");
  }
  const tokenUnits = await client.readContract({
    address: asset.evmContractAddress,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [owner],
  });
  if (typeof tokenUnits !== "bigint") {
    throw new Error("HyperEvmReader: balanceOf returned non-bigint data");
  }
  return {
    token: fromUnits(tokenUnits, asset.evmWeiDecimals),
    hype: fromUnits(hypeWei, HYPE_WEI_DECIMALS),
  };
}

/** 官方固定 200k gas，gasPrice 是下一 small block base gas。 */
export async function quoteCoreToEvmGas(client: HyperEvmReaderClient): Promise<HyperEvmGasQuote> {
  return gasQuote(CORE_TO_EVM_GAS_LIMIT, await client.getGasPrice());
}

export async function quoteEvmToCoreGas(
  client: HyperEvmReaderClient,
  owner: Address,
  asset: CoreEvmTransferAsset,
  amount: string,
): Promise<HyperEvmGasQuote> {
  const [gasLimit, gasPriceWei] = await Promise.all([
    estimateEvmToCoreGasLimit(client, owner, asset, amount),
    client.getGasPrice(),
  ]);
  return gasQuote(gasLimit, gasPriceWei);
}

async function estimateEvmToCoreGasLimit(
  client: HyperEvmReaderClient,
  owner: Address,
  asset: CoreEvmTransferAsset,
  amount: string,
): Promise<bigint> {
  if (await needsCoreDepositWalletApproval(client, owner, asset, amount)) {
    const approvalGas = await client.estimateGas({
      account: owner,
      ...buildCoreDepositWalletApproval(asset, amount),
    });
    return approvalGas + CORE_DEPOSIT_WALLET_DEPOSIT_GAS_FALLBACK;
  }
  return client.estimateGas({ account: owner, ...buildEvmToCoreTransaction(asset, amount) });
}
