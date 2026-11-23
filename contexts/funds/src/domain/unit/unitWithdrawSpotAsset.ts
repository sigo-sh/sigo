/**
 * unitWithdrawSpotAsset — Unit 提现要发送的 HyperCore spot token 解析（SIGLA-877 / SIGLA-924）。
 *
 * 两壳共用的纯解析：capability 的 `coreToken` 给出当前网络 Unit wrapped token 的 `tokenId`，
 * 在实时 spot 元数据里**按 tokenId** 找到那一枚（名字不作数——同名 token 可并存，见
 * {@link UnitCoreToken}），再以它的 token index 找余额行。wire 字段与精度一律来自实时元数据
 * （`createCoreTokenSendAsset`），不硬编码。
 *
 * 余额行不存在（dust 被过滤或从未持有过）按 0 处理——但只在余额快照已就绪时成立
 * （SIGLA-891）：空列表分不清「没加载 / 读失败」与「真没持有」，故另发布 `balanceStatus`
 * （{@link resolveUnitWithdrawSpotAssetState}），未就绪时壳不许把 0 当余额。
 *
 * 入参只取结构子集：本 context 不依赖 `@sigla/spot`，壳把 spot 读模型原样喂进来即可。
 */
import BigNumber from "bignumber.js";

import {
  createCoreTokenSendAsset,
  type CoreTokenSendSpotAsset,
} from "../core-token-send/CoreTokenSendAsset";
import type { UnitCoreToken } from "../funding-capability/FundingCapability";

const ZERO = new BigNumber(0);

/** spotMeta token 的结构子集。 */
export interface UnitWithdrawSpotTokenMetadata {
  readonly name: string;
  readonly index: number;
  readonly tokenId: string;
  readonly weiDecimals: number;
  readonly isHyperEvmNative: boolean;
}

/** spot 余额行的结构子集；按 token index 定位（名字不唯一）。 */
export interface UnitWithdrawSpotBalance {
  readonly token: number;
  readonly total: BigNumber;
  readonly hold: BigNumber;
  readonly spotHold: BigNumber | null;
}

export interface UnitWithdrawSpotAsset {
  readonly asset: CoreTokenSendSpotAsset | null;
  /**
   * spot 元数据已到、但本网络找不到这枚 tokenId（或精度非法无法安全组装 wire）——壳据此给
   * 「本网络不可用」态，不拿占位精度去校验金额，更不发别的 token。
   */
  readonly unsupported: boolean;
  readonly total: BigNumber;
  /** 官方口径 `spotHold ?? hold`，与 Core Token Send 同一口径。 */
  readonly hold: BigNumber;
}

export function resolveUnitWithdrawSpotAsset(
  coreToken: UnitCoreToken | null,
  tokens: readonly UnitWithdrawSpotTokenMetadata[],
  balances: readonly UnitWithdrawSpotBalance[],
): UnitWithdrawSpotAsset {
  const tokenId = coreToken?.tokenId.toLowerCase() ?? null;
  const metadata =
    tokenId === null ? undefined : tokens.find((token) => token.tokenId.toLowerCase() === tokenId);
  const asset =
    metadata === undefined
      ? null
      : createCoreTokenSendAsset({
          name: metadata.name,
          tokenIndex: metadata.index,
          tokenId: metadata.tokenId,
          weiDecimals: metadata.weiDecimals,
          isHyperEvmNative: metadata.isHyperEvmNative,
        });
  const balance =
    asset === null ? undefined : balances.find((row) => row.token === asset.tokenIndex);

  return {
    asset,
    unsupported: tokens.length > 0 && asset === null,
    total: balance?.total ?? ZERO,
    hold: balance?.spotHold ?? balance?.hold ?? ZERO,
  };
}

/**
 * spot 余额快照就绪态：`loading` = 快照未到（或无地址），`unavailable` = 读失败（可重试），
 * `ready` = 已加载——此时余额行缺失才等于真 0。
 */
export type UnitWithdrawBalanceStatus = "loading" | "unavailable" | "ready";

export interface UnitWithdrawSpotAssetState extends UnitWithdrawSpotAsset {
  readonly balanceStatus: UnitWithdrawBalanceStatus;
}

/** spot 余额读的结构子集（`useSpotBalanceList` 的返回满足它）。 */
export interface UnitWithdrawSpotBalanceRead {
  readonly balances: readonly UnitWithdrawSpotBalance[];
  readonly isLoading: boolean;
  readonly isError: boolean;
}

export function unitWithdrawBalanceStatus(
  hasAddress: boolean,
  isLoading: boolean,
  isError: boolean,
): UnitWithdrawBalanceStatus {
  if (isError) return "unavailable";
  return !hasAddress || isLoading ? "loading" : "ready";
}

/** 解析 + 余额就绪态一次给齐：壳只把 spot 两条读原样喂进来。 */
export function resolveUnitWithdrawSpotAssetState(
  coreToken: UnitCoreToken | null,
  tokens: readonly UnitWithdrawSpotTokenMetadata[],
  balanceRead: UnitWithdrawSpotBalanceRead,
  hasAddress: boolean,
): UnitWithdrawSpotAssetState {
  return {
    ...resolveUnitWithdrawSpotAsset(coreToken, tokens, balanceRead.balances),
    balanceStatus: unitWithdrawBalanceStatus(
      hasAddress,
      balanceRead.isLoading,
      balanceRead.isError,
    ),
  };
}
