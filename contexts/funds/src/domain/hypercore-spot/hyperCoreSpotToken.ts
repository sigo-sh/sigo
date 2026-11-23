/**
 * hyperCoreSpotToken —— Spot 发布的 token 元数据 / 余额行 → funds 资产的结构适配。
 *
 * Core↔EVM 划转、Core Token Send、HyperEVM USDC route 的执行资产都由 Spot 发布的 token 元数据
 * 装配，但本 context 不依赖 `@sigla/spot`（横向 context 不互引，ADR-0107 / ADR-0145 Addendum）。
 * 故这里只声明本 context 需要的**结构子集**：Spot 的 `SpotTokenMetadata` / `SpotBalance` 结构上
 * 满足它，壳把 spot 读模型原样喂进来即可。字段映射与 USDC 定位口径只在这里写一次——原先两壳
 * 各抄一份适配器。
 */
import BigNumber from "bignumber.js";

import {
  createCoreTokenSendAsset,
  type CoreTokenSendSpotAsset,
} from "../core-token-send/CoreTokenSendAsset";
import {
  createCoreEvmTransferAsset,
  type CoreEvmTransferAssetInput,
  type CoreEvmTransferAvailability,
} from "../CoreEvmTransferAsset";

/** spotMeta token 的结构子集（`SpotTokenMetadata` 满足它）。 */
export interface HyperCoreSpotToken {
  /** L1 名（`sendAsset.token` 等签名载荷用）。 */
  readonly name: string;
  /** Spot Token Display Name（ADR-0167）；只进渲染。 */
  readonly displayName: string;
  readonly index: number;
  readonly tokenId: string;
  readonly weiDecimals: number;
  readonly evmContract: CoreEvmTransferAssetInput["evmContract"];
  readonly isHyperEvmNative: boolean;
}

/** spot 余额行的结构子集（`SpotBalance` 满足它）；`available` 即该行可动用额。 */
export interface HyperCoreSpotBalanceRow {
  readonly coin: string;
  readonly available: BigNumber;
}

const ZERO = new BigNumber(0);

/** Spot token 元数据 → Core↔EVM 划转资产可用性；CoreDepositWallet（USDC）地址按当前网络传入。 */
export function coreEvmTransferAvailabilityOf(
  token: HyperCoreSpotToken,
  coreDepositWallet: CoreEvmTransferAssetInput["coreDepositWallet"],
): CoreEvmTransferAvailability {
  return createCoreEvmTransferAsset({
    name: token.name,
    displayName: token.displayName,
    tokenIndex: token.index,
    tokenId: token.tokenId,
    coreWeiDecimals: token.weiDecimals,
    evmContract: token.evmContract,
    isHyperEvmNative: token.isHyperEvmNative,
    coreDepositWallet,
  });
}

/** 元数据未收录（或精度非法）时为 `null`——没法安全组装 wire，Send 不可用。 */
export function toCoreTokenSendAsset(
  token: Omit<HyperCoreSpotToken, "evmContract"> | null | undefined,
): CoreTokenSendSpotAsset | null {
  if (token === null || token === undefined) return null;
  return createCoreTokenSendAsset({
    name: token.name,
    displayName: token.displayName,
    tokenIndex: token.index,
    tokenId: token.tokenId,
    weiDecimals: token.weiDecimals,
    isHyperEvmNative: token.isHyperEvmNative,
  });
}

/** spotMeta 里的 USDC token（HyperEVM route 的执行资产来源）。 */
export function findHyperCoreUsdcToken<TToken extends HyperCoreSpotToken>(
  tokens: readonly TToken[],
): TToken | undefined {
  return tokens.find((token) => token.name === "USDC");
}

/** Spot USDC 可动用额；余额行不存在（从未持有）按 0。 */
export function hyperCoreUsdcAvailable(balances: readonly HyperCoreSpotBalanceRow[]): BigNumber {
  return balances.find((balance) => balance.coin === "USDC")?.available ?? ZERO;
}
