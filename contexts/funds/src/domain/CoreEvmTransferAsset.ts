import BigNumber from "bignumber.js";

import type { Address } from "@sigla/shared-kernel";

/** HYPE 的固定 system address（非派生）；Core Token Send 的目的地守卫复用。 */
export const HYPE_SYSTEM_ADDRESS = "0x2222222222222222222222222222222222222222" as const;
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
/** HyperEVM 原生 gas token（HYPE）的 EVM 侧精度（官方前端 `nativeCurrency.decimals: 18`）。 */
const HYPER_EVM_NATIVE_WEI_DECIMALS = 18;
const SYSTEM_ADDRESS_TOKEN_HEX_LENGTH = 38;

export interface CoreEvmTransferAssetInput {
  /** L1 名：拼 `hyperliquidToken`。 */
  readonly name: string;
  /** Spot Token Display Name（ADR-0167）；缺省 = L1 名。 */
  readonly displayName?: string;
  readonly tokenIndex: number;
  readonly tokenId: string;
  readonly coreWeiDecimals: number;
  readonly evmContract: {
    readonly address: Address;
    readonly extraWeiDecimals: number;
  } | null;
  readonly isHyperEvmNative: boolean;
  /**
   * 当前网络的 USDC CoreDepositWallet 与 HyperEVM 原生 USDC（`NetworkConfig` 发布）。spotMeta 里
   * USDC 的 `evmContract` 就是 CoreDepositWallet——它不是 ERC-20（`balanceOf` 恒 revert、禁止直接
   * `transfer`），命中时余额 / approve 走原生 USDC，EVM→Core 走 `deposit`。
   * https://github.com/circlefin/hyperevm-circle-contracts/blob/master/src/CoreDepositWallet.sol
   */
  readonly coreDepositWallet: {
    readonly walletAddress: Address;
    readonly usdcAddress: Address;
  };
}

export interface CoreEvmTransferAsset {
  /** L1 名（协议身份）。 */
  readonly name: string;
  /** 展示名（Spot Token Display Name）；只进渲染。 */
  readonly displayName: string;
  readonly tokenIndex: number;
  readonly tokenId: string;
  readonly hyperliquidToken: string;
  readonly systemAddress: Address;
  readonly kind: "erc20" | "native" | "coreDepositWallet";
  /** HyperEVM 侧持币的 ERC-20（查余额 / approve 的对象）；native 为 null。 */
  readonly evmContractAddress: Address | null;
  /** 仅 `coreDepositWallet` kind 非 null：EVM→Core 调它的 `deposit`。 */
  readonly coreDepositWalletAddress: Address | null;
  readonly coreWeiDecimals: number;
  readonly evmWeiDecimals: number;
  readonly extraWeiDecimals: number;
  readonly transferableDecimals: number;
}

export type CoreEvmTransferAvailability =
  | { readonly available: true; readonly asset: CoreEvmTransferAsset }
  | { readonly available: false; readonly reason: "unlinked" | "invalidMetadata" };

export type CoreEvmTransferAmountValidation =
  | { readonly valid: true; readonly amount: BigNumber }
  | {
      readonly valid: false;
      readonly reason: "invalidAmount" | "unrepresentable" | "insufficientBalance";
    };

export type CoreEvmGasValidation =
  { readonly valid: true } | { readonly valid: false; readonly missingHype: BigNumber };

function isValidDecimals(value: number): boolean {
  return Number.isInteger(value) && value >= 0;
}

function quantizeDown(value: BigNumber, decimals: number): BigNumber {
  return value.decimalPlaces(decimals, BigNumber.ROUND_DOWN);
}

/**
 * HL token system address：首字节 `0x20`，其余 19 bytes 用 big-endian 编码 token index。
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/hyperevm/hypercore-less-than-greater-than-hyperevm-transfers#system-addresses
 */
export function deriveCoreEvmSystemAddress(tokenIndex: number): Address {
  if (!Number.isSafeInteger(tokenIndex) || tokenIndex < 0) {
    throw new RangeError("CoreEvmTransferAsset: token index must be a non-negative safe integer");
  }
  return `0x20${BigInt(tokenIndex).toString(16).padStart(SYSTEM_ADDRESS_TOKEN_HEX_LENGTH, "0")}`;
}

type LinkedContractKind = Exclude<CoreEvmTransferAsset["kind"], "native">;

function resolveKind(
  input: CoreEvmTransferAssetInput,
  linkedContract: Address,
): LinkedContractKind {
  return linkedContract.toLowerCase() === input.coreDepositWallet.walletAddress.toLowerCase()
    ? "coreDepositWallet"
    : "erc20";
}

function resolveEvmAddresses(
  kind: LinkedContractKind,
  linkedContract: Address,
  usdcAddress: Address,
): Pick<CoreEvmTransferAsset, "evmContractAddress" | "coreDepositWalletAddress"> {
  switch (kind) {
    case "erc20":
      return { evmContractAddress: linkedContract, coreDepositWalletAddress: null };
    case "coreDepositWallet":
      return { evmContractAddress: usdcAddress, coreDepositWalletAddress: linkedContract };
  }
}

/**
 * HYPE 链接的是 HyperEVM 原生余额而非 ERC-20，EVM 侧精度恒为原生币的 18 位。
 * spotMeta 的 `evmContract` 对它不可依赖：testnet 给零地址、**mainnet 给 `null`**（2026-10-04 实测）；
 * 给了就必须自洽（零地址且两侧精度合计 18），否则视为元数据异常。
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/hyperevm/hypercore-less-than-greater-than-hyperevm-transfers
 */
function createNativeAsset(input: CoreEvmTransferAssetInput): CoreEvmTransferAvailability {
  const extraWeiDecimals = HYPER_EVM_NATIVE_WEI_DECIMALS - input.coreWeiDecimals;
  const contract = input.evmContract;
  if (
    !isValidDecimals(input.coreWeiDecimals) ||
    extraWeiDecimals < 0 ||
    (contract !== null &&
      (contract.address.toLowerCase() !== ZERO_ADDRESS ||
        contract.extraWeiDecimals !== extraWeiDecimals))
  ) {
    return { available: false, reason: "invalidMetadata" };
  }
  return {
    available: true,
    asset: {
      name: input.name,
      displayName: input.displayName ?? input.name,
      tokenIndex: input.tokenIndex,
      tokenId: input.tokenId,
      hyperliquidToken: `${input.name}:${input.tokenId}`,
      systemAddress: HYPE_SYSTEM_ADDRESS,
      kind: "native",
      evmContractAddress: null,
      coreDepositWalletAddress: null,
      coreWeiDecimals: input.coreWeiDecimals,
      evmWeiDecimals: HYPER_EVM_NATIVE_WEI_DECIMALS,
      extraWeiDecimals,
      transferableDecimals: input.coreWeiDecimals,
    },
  };
}

export function createCoreEvmTransferAsset(
  input: CoreEvmTransferAssetInput,
): CoreEvmTransferAvailability {
  if (input.isHyperEvmNative) return createNativeAsset(input);
  if (input.evmContract === null) return { available: false, reason: "unlinked" };

  if (input.evmContract.address.toLowerCase() === ZERO_ADDRESS) {
    return { available: false, reason: "invalidMetadata" };
  }
  const kind = resolveKind(input, input.evmContract.address);
  const evmWeiDecimals = input.coreWeiDecimals + input.evmContract.extraWeiDecimals;
  if (!isValidDecimals(input.coreWeiDecimals) || !isValidDecimals(evmWeiDecimals)) {
    return { available: false, reason: "invalidMetadata" };
  }

  return {
    available: true,
    asset: {
      name: input.name,
      displayName: input.displayName ?? input.name,
      tokenIndex: input.tokenIndex,
      tokenId: input.tokenId,
      hyperliquidToken: `${input.name}:${input.tokenId}`,
      systemAddress: deriveCoreEvmSystemAddress(input.tokenIndex),
      kind,
      ...resolveEvmAddresses(kind, input.evmContract.address, input.coreDepositWallet.usdcAddress),
      coreWeiDecimals: input.coreWeiDecimals,
      evmWeiDecimals,
      extraWeiDecimals: input.evmContract.extraWeiDecimals,
      transferableDecimals: Math.min(input.coreWeiDecimals, evmWeiDecimals),
    },
  };
}

export function validateCoreEvmTransferAmount(
  asset: CoreEvmTransferAsset,
  input: string,
  sourceBalance: BigNumber,
): CoreEvmTransferAmountValidation {
  const amount = new BigNumber(input);
  if (!amount.isFinite() || !amount.isGreaterThan(0)) {
    return { valid: false, reason: "invalidAmount" };
  }
  if (!amount.shiftedBy(asset.transferableDecimals).isInteger()) {
    return { valid: false, reason: "unrepresentable" };
  }
  if (amount.isGreaterThan(sourceBalance)) {
    return { valid: false, reason: "insufficientBalance" };
  }
  return { valid: true, amount };
}

export function toEvmTransferUnits(asset: CoreEvmTransferAsset, amount: string): bigint {
  return BigInt(
    new BigNumber(normalizeCoreEvmTransferAmount(asset, amount))
      .shiftedBy(asset.evmWeiDecimals)
      .toFixed(0),
  );
}

export function normalizeCoreEvmTransferAmount(
  asset: CoreEvmTransferAsset,
  amount: string,
): string {
  const validation = validateCoreEvmTransferAmount(asset, amount, new BigNumber(amount));
  if (!validation.valid) throw new RangeError(`CoreEvmTransferAsset: ${validation.reason}`);
  return validation.amount.toFixed();
}

export function toCoreTransferAmount(asset: CoreEvmTransferAsset, evmUnits: bigint): string {
  const units = new BigNumber(evmUnits.toString());
  if (
    asset.extraWeiDecimals > 0 &&
    !units.modulo(new BigNumber(10).pow(asset.extraWeiDecimals)).isZero()
  ) {
    throw new RangeError("CoreEvmTransferAsset: EVM units would burn a non-round tail");
  }
  const amount = units.shiftedBy(-asset.evmWeiDecimals);
  if (!amount.shiftedBy(asset.transferableDecimals).isInteger()) {
    throw new RangeError("CoreEvmTransferAsset: amount is not representable on both sides");
  }
  return amount.toFixed();
}

/**
 * 余额 / available 展示值：向下量化到 `transferableDecimals`（与 {@link getCoreEvmTransferMax} 同一方向），按精度补零成定长串。
 * 裸 `toFixed(n)` 默认 HALF_UP，末位进位后显示额会超过真实可转额（SIGLA-1393 #5）。
 */
export function floorCoreEvmTransferBalance(
  asset: CoreEvmTransferAsset,
  balance: BigNumber,
): string {
  return BigNumber.maximum(balance, 0).toFixed(asset.transferableDecimals, BigNumber.ROUND_DOWN);
}

export function getCoreEvmTransferMax(
  asset: CoreEvmTransferAsset,
  sourceBalance: BigNumber,
  gasCostHype: BigNumber,
): BigNumber {
  const available = asset.kind === "native" ? sourceBalance.minus(gasCostHype) : sourceBalance;
  return quantizeDown(BigNumber.maximum(available, 0), asset.transferableDecimals);
}

export function validateCoreEvmGas(
  asset: CoreEvmTransferAsset,
  amount: string,
  gasCostHype: BigNumber,
  sourceHypeBalance: BigNumber,
): CoreEvmGasValidation {
  const required = asset.kind === "native" ? new BigNumber(amount).plus(gasCostHype) : gasCostHype;
  if (sourceHypeBalance.isGreaterThanOrEqualTo(required)) return { valid: true };
  return { valid: false, missingHype: required.minus(sourceHypeBalance) };
}
