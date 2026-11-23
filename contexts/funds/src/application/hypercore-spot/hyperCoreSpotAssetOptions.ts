/**
 * hyperCoreSpotAssetOptions —— Send / EVM Transfer 币种下拉的候选集装配（SIGLA-1293）。
 *
 * 候选集是**用户自己的 spot 余额行**投影成 funds 资产 + 估值；funds 不依赖 spot，壳把
 * `@sigla/spot` 的余额行 / 元数据查询 / markPx 原样喂进来（`SpotBalance` 结构上满足
 * {@link HyperCoreSpotOptionBalance}），资产构造、可用性、估值与排序口径只在这里写一次。
 */
import type BigNumber from "bignumber.js";

import type { CoreTokenSendSpotAsset } from "../../domain/core-token-send/CoreTokenSendAsset";
import type { CoreEvmTransferAsset } from "../../domain/CoreEvmTransferAsset";
import {
  toCoreTokenSendAsset,
  type HyperCoreSpotToken,
} from "../../domain/hypercore-spot/hyperCoreSpotToken";
import { compareByUsdcValuationDesc, usdcValuationFor } from "../../domain/usdcValuation";
import {
  toCoreEvmTransferAvailability,
  type HyperCoreSpotNetworkConfig,
} from "./hyperCoreSpotAssets";

/** spot 余额行里候选集装配要读的结构子集（`SpotBalance` 满足它）。 */
export interface HyperCoreSpotOptionBalance {
  readonly displayName: string;
  readonly total: BigNumber;
  readonly available: BigNumber;
  readonly hold: BigNumber;
  /** 官方 Send 口径的 hold 优先源；缺席为 null。 */
  readonly spotHold: BigNumber | null;
}

/** Send 候选集的输入：余额行 + 逐行查元数据 / markPx（壳从 `@sigla/spot` 读模型接线）。 */
export interface CoreTokenSendCoinOptionsInput<TBalance extends HyperCoreSpotOptionBalance> {
  readonly balances: readonly TBalance[];
  readonly tokenFor: (balance: TBalance) => Omit<HyperCoreSpotToken, "evmContract"> | null;
  readonly markPxFor: (balance: TBalance) => string | null;
}

/** EVM Transfer 已链接资产的输入（批量读 EVM 侧余额前用，不需要估值）。 */
export interface LinkedCoreEvmTransferAssetsInput<TBalance extends HyperCoreSpotOptionBalance> {
  readonly balances: readonly TBalance[];
  readonly tokenFor: (balance: TBalance) => HyperCoreSpotToken | null;
}

/** EVM Transfer 候选集的输入：在已链接资产输入之上加估值来源。 */
export interface CoreEvmTransferAssetOptionsInput<
  TBalance extends HyperCoreSpotOptionBalance,
> extends LinkedCoreEvmTransferAssetsInput<TBalance> {
  readonly markPxFor: (balance: TBalance) => string | null;
  /** EVM 侧批量余额读（`useHyperEvmBalancesBatch().balanceFor`）；未到为 undefined。 */
  readonly evmBalanceFor: (tokenIndex: number) => BigNumber | undefined;
}

// 输入为 null（弹窗关着 / 不需要候选集）时交稳定空数组：下游批量读按空数组禁用查询。
const EMPTY_COIN_OPTIONS: readonly CoreTokenSendCoinOption[] = [];
const EMPTY_TRANSFER_OPTIONS: readonly CoreEvmTransferAssetOption[] = [];
const EMPTY_LINKED_ASSETS: readonly CoreEvmTransferAsset[] = [];

/** 币种下拉的一项：Send 弹窗切到这个币时要用的资产、展示名与额度口径。 */
export interface CoreTokenSendCoinOption {
  readonly asset: CoreTokenSendSpotAsset;
  readonly coin: string;
  readonly total: BigNumber;
  /** 官方 Send 口径 `spotHold ?? hold`（`SpotBalance` 的 `spotAvailable` 同源）。 */
  readonly hold: BigNumber;
  /** spot total × markPx 的 USDC 估值（SIGLA-1293，同 Balances 表 USDC Value 口径）；markPx 缺席为 null。 */
  readonly usdcValue: BigNumber | null;
}

/** 币种下拉的一项：可跨 Core↔EVM 的资产 + 展示名 + Core 侧可用额（`SpotBalance.available`）。 */
export interface CoreEvmTransferAssetOption {
  readonly asset: CoreEvmTransferAsset;
  readonly coin: string;
  readonly coreBalance: BigNumber;
  /** Spot → EVM 方向下拉估值来源：spot total × markPx；markPx 缺席为 null。 */
  readonly spotUsdcValue: BigNumber | null;
  /** EVM → Spot 方向下拉估值来源：EVM 链上余额 × markPx；批量读未到或 markPx 缺席为 null。 */
  readonly evmUsdcValue: BigNumber | null;
}

/**
 * Send 币种下拉的候选集：**用户自己的 spot 余额行**，不是全量 token 宇宙——webData2 的
 * `balances` 本身就只含持有过的 token，所以「只列我持有的」不需要额外过滤。
 *
 * 刻意不按 `total > 0` 再筛一道：余额表上零额度的行同样点得开 Send，把它从下拉里筛掉会让
 * 「从那一行点进来」的币种在自己的下拉里找不到。元数据缺失（精度非法 / 未收录）的行没法安全
 * 组装 wire，才是唯一的排除项。
 *
 * 排序按估值降序（官方同），估值为 null 的项沉底并按币名排序——官方把这类当 0 处理直接从下拉
 * 剔除，我方保留零额度行（上段原因），故必须给一个排序位置与显示值（由调用方渲染 `--`）。
 */
export function toCoreTokenSendCoinOptions<TBalance extends HyperCoreSpotOptionBalance>(
  input: CoreTokenSendCoinOptionsInput<TBalance> | null,
): readonly CoreTokenSendCoinOption[] {
  if (input === null) return EMPTY_COIN_OPTIONS;
  const options: CoreTokenSendCoinOption[] = [];
  for (const balance of input.balances) {
    const asset = toCoreTokenSendAsset(input.tokenFor(balance));
    if (asset === null) continue;
    options.push({
      asset,
      coin: balance.displayName,
      total: balance.total,
      hold: balance.spotHold ?? balance.hold,
      usdcValue: usdcValuationFor(balance.total, input.markPxFor(balance)),
    });
  }
  return options.sort(compareByUsdcValuationDesc);
}

/** 候选集里已链接 HyperEVM 的资产——批量读 EVM 侧余额前要先知道查哪些 token（SIGLA-1293）。 */
export function linkedCoreEvmTransferAssets<TBalance extends HyperCoreSpotOptionBalance>(
  input: LinkedCoreEvmTransferAssetsInput<TBalance> | null,
  network: HyperCoreSpotNetworkConfig,
): readonly CoreEvmTransferAsset[] {
  if (input === null) return EMPTY_LINKED_ASSETS;
  const assets: CoreEvmTransferAsset[] = [];
  for (const balance of input.balances) {
    const metadata = input.tokenFor(balance);
    if (metadata === null) continue;
    const availability = toCoreEvmTransferAvailability(metadata, network);
    if (availability.available) assets.push(availability.asset);
  }
  return assets;
}

/**
 * EVM Transfer 币种下拉候选集：**用户自己的 spot 余额行**里已链接 HyperEVM 的那些（官方同：
 * 只列持有币，不是全量 token 宇宙）。未链接 / 元数据非法的行没法组装 wire，是唯一排除项。
 *
 * 排序按币名字母序（官方 `t3`，不是估值——与 Send 口径不同，triage 已核实）。
 */
export function toCoreEvmTransferAssetOptions<TBalance extends HyperCoreSpotOptionBalance>(
  input: CoreEvmTransferAssetOptionsInput<TBalance> | null,
  network: HyperCoreSpotNetworkConfig,
): readonly CoreEvmTransferAssetOption[] {
  if (input === null) return EMPTY_TRANSFER_OPTIONS;
  const options: CoreEvmTransferAssetOption[] = [];
  for (const balance of input.balances) {
    const metadata = input.tokenFor(balance);
    if (metadata === null) continue;
    const availability = toCoreEvmTransferAvailability(metadata, network);
    if (!availability.available) continue;
    const markPx = input.markPxFor(balance);
    const evmBalance = input.evmBalanceFor(availability.asset.tokenIndex);
    options.push({
      asset: availability.asset,
      coin: balance.displayName,
      coreBalance: balance.available,
      spotUsdcValue: usdcValuationFor(balance.total, markPx),
      evmUsdcValue: evmBalance === undefined ? null : usdcValuationFor(evmBalance, markPx),
    });
  }
  return [...options].sort((a, b) => a.coin.localeCompare(b.coin));
}
