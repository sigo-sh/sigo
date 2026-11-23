/**
 * hyperCoreSpotAssets —— Spot 读模型 → funds 资产的适配里**依赖当前网络配置**的那一半
 * （CoreDepositWallet 地址、Core↔EVM kill switch）。纯映射在 `domain/hypercore-spot`；两壳只负责
 * 调 `@sigla/spot` 的读 hook 并把结果原样喂进来（funds 不依赖 spot，接线归壳——但口径归这里）。
 */
import type { MarketDataDemand, NetworkConfig } from "@sigla/shared-kernel";

import type {
  CoreEvmTransferAsset,
  CoreEvmTransferAvailability,
} from "../../domain/CoreEvmTransferAsset";
import {
  coreEvmTransferAvailabilityOf,
  findHyperCoreUsdcToken,
  type HyperCoreSpotToken,
} from "../../domain/hypercore-spot/hyperCoreSpotToken";

/** 本文件读的网络配置切片（结构性接口；调用方传平台 runtime 的 NetworkConfig）。 */
export type HyperCoreSpotNetworkConfig = Pick<
  NetworkConfig,
  "getCoreDepositWalletAddress" | "getHyperEvmUsdcAddress" | "isCoreEvmTransferEnabled"
>;

/**
 * Spot token 元数据 → Core↔EVM 划转资产可用性（CoreDepositWallet 取当前网络）；
 * 元数据缺失（null / undefined，余额行 / 顶栏还没读到）⇒ null。
 */
export function toCoreEvmTransferAvailability(
  token: HyperCoreSpotToken,
  network: HyperCoreSpotNetworkConfig,
): CoreEvmTransferAvailability;
export function toCoreEvmTransferAvailability(
  token: HyperCoreSpotToken | null | undefined,
  network: HyperCoreSpotNetworkConfig,
): CoreEvmTransferAvailability | null;
export function toCoreEvmTransferAvailability(
  token: HyperCoreSpotToken | null | undefined,
  network: HyperCoreSpotNetworkConfig,
): CoreEvmTransferAvailability | null {
  if (token === null || token === undefined) return null;
  return coreEvmTransferAvailabilityOf(token, {
    walletAddress: network.getCoreDepositWalletAddress(),
    usdcAddress: network.getHyperEvmUsdcAddress(),
  });
}

/**
 * HyperEVM USDC route 要订 Spot 元数据的需求：在调用方需求之上叠 Core↔EVM kill switch
 * （`network.isCoreEvmTransferEnabled()`）。开关关着就不订——不发布就不会露出一条
 * 选得中却签不出的死 route（`useCoreEvmTransfer` 的 `isEnabled` 只管执行安全）。
 * 调用方的 demand 须已叠屏级需求（ADR-0130），屏失焦时本订阅一并停。
 */
export function hyperEvmUsdcAssetDemand(
  demand: MarketDataDemand,
  network: HyperCoreSpotNetworkConfig,
): MarketDataDemand {
  const gated = demand.data && network.isCoreEvmTransferEnabled();
  return { display: demand.display && gated, data: gated };
}

/**
 * HyperEVM route 的执行资产：从实时 Spot 元数据定位 USDC 现构。`gatedDemand` 须是
 * {@link hyperEvmUsdcAssetDemand} 的结果。未开闸 / 读不到 / 未链接时返回 null——
 * `getFundingRoutes` 据此不追加该 route（fail safe，同 Funding Capability 发布门判据）。
 */
export function hyperEvmUsdcAsset(
  tokens: readonly HyperCoreSpotToken[],
  gatedDemand: MarketDataDemand,
  network: HyperCoreSpotNetworkConfig,
): CoreEvmTransferAsset | null {
  if (!gatedDemand.data) return null;
  const usdc = findHyperCoreUsdcToken(tokens);
  if (usdc === undefined) return null;
  const availability = toCoreEvmTransferAvailability(usdc, network);
  return availability.available ? availability.asset : null;
}
