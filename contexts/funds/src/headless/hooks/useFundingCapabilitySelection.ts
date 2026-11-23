/**
 * useFundingCapabilitySelection —— Deposit / Withdraw 共用的 capability 选择态（两壳共用）。
 *
 * 两个选择（Asset / Network）都是 capability 的投影，壳不持有任何资产或 route 清单。发布门
 * （vendor 授权、Unit 提现网络闸、USDT 兑换放量白名单、launch 资产、vendor API）全部从
 * 平台 runtime 的 NetworkConfig 自读——原先两壳各接一遍，一壳漏门即该壳失败打开。
 *
 * capability 发布不出来（vendor 未授权 / 报价漂移 / 上游读不到）时 `isUnavailable` 为真，壳据此
 * 渲染不可用态而不是一张点不动的死表单。执行仍绑在既有 `FundingRoute` 上（USDC）：Unit 等
 * vendor 资产（form=address）本就没有 route，`route` 落到 `configuredRoutes` 的默认 USDC route，
 * 纯粹是占位值，只喂给 USDC 专属 amount-form 下游 hook——壳必须先按 `capability.form` 分叉，
 * address / swap 分支绝不能把这个 route 当真去执行。
 */
import { useState } from "react";

import { useCurrentNetwork, usePlatformRuntime } from "@sigla/runtime-registry";
import type { NetworkConfig } from "@sigla/shared-kernel";

import type { CoreEvmTransferAsset } from "../../domain/CoreEvmTransferAsset";
import { fundingAssetForCoin } from "../../domain/funding-capability/fundingAssetForCoin";
import type { FundingDirection } from "../../domain/funding-capability/FundingCapability";
import type { FundingCapabilityInput } from "../../domain/funding-capability/resolveFundingCapabilities";
import {
  selectFundingCapability,
  type FundingCapabilitySelectionInput,
  type ResolvedFundingCapabilitySelection,
} from "../../domain/funding-capability/selectFundingCapability";
import {
  getFundingRoutes,
  type FundingRoute,
  type FundingRouteId,
} from "../../domain/FundingRoute";
import { getUnitVendorConfig } from "../../infrastructure/unit/unitVendorConfig";
import { useFundingCapabilities } from "./useFundingCapabilities";
import { useUsdcRouting } from "./useUsdcRouting";

/** 选择态 = 纯派生（`selectFundingCapability`）+ 三个选择动作。 */
export interface FundingCapabilitySelection extends ResolvedFundingCapabilitySelection {
  readonly selectAsset: (symbol: string) => void;
  readonly selectCapability: (id: string) => void;
  readonly selectRoute: (routeId: FundingRouteId) => void;
}

export interface UseFundingCapabilitySelectionOptions {
  /** 读是否在场（web 弹窗关着时为 false，不发任何读）；缺省 true。 */
  readonly enabled?: boolean;
  /**
   * HyperEVM route 的执行资产（`hyperEvmUsdcAsset`）；null/缺省时不追加该 route。壳按
   * `offersHyperEvmRoute(direction, masterWallet)` 决定要不要读、要不要传。
   */
  readonly hyperEvmUsdcAsset?: CoreEvmTransferAsset | null;
  /**
   * 当前 HL master 地址——USDT 兑换充值放量前按白名单发布（SIGLA-879/880）。缺省 null ⇒
   * 白名单期内不发布 USDT（提现方向本就没有 USDT，无需传）。
   */
  readonly account?: string | null;
  /**
   * 入口预选的当前币（perp coin 或 spot token 名，SIGLA-887），经 `fundingAssetForCoin` 换成显示
   * 符号。未发布该资产的 capability 时回落默认首项（first-party USDC 恒先发布）。
   */
  readonly requestedCoin?: string | null;
}

/**
 * 选择态的读输入：执行 route 配置、已发布 capability 与两个在途标志。生产由
 * {@link useFundingCapabilitySelection} 内部读出；`@sigla/funds/testing` 的替身改喂假读集，
 * 驱动同一份选择态（壳测试不复刻选择逻辑）。
 */
export type FundingCapabilityReads = Omit<
  FundingCapabilitySelectionInput,
  "assetSymbol" | "capabilityId"
>;

export function useFundingCapabilitySelection(
  direction: FundingDirection,
  options: UseFundingCapabilitySelectionOptions = {},
): FundingCapabilitySelection {
  return useFundingCapabilitySelectionState(
    useFundingCapabilityReads(direction, options),
    options.requestedCoin ?? null,
  );
}

function useFundingCapabilityReads(
  direction: FundingDirection,
  {
    enabled = true,
    hyperEvmUsdcAsset = null,
    account = null,
  }: UseFundingCapabilitySelectionOptions,
): FundingCapabilityReads {
  const { network } = usePlatformRuntime();
  // usdcRouting `.data` 恒有值（Legacy 占位 → 读到即刷新为真实按方向默认，见 useUsdcRouting）；
  // 占位期间 `isFetched` 为假，据此向壳暴露 isRouteResolving。
  const usdcRoutingQuery = useUsdcRouting(enabled);
  const configuredRoutes = getFundingRoutes(
    network,
    direction,
    usdcRoutingQuery.data,
    hyperEvmUsdcAsset,
  );
  const { published, isVendorPending } = useFundingCapabilities({
    ...fundingCapabilityGates(network, direction, configuredRoutes, account),
    enabled,
  });
  return {
    configuredRoutes,
    published,
    isVendorPending,
    isUsdcRoutingFetched: usdcRoutingQuery.isFetched,
  };
}

/** 发布门 + vendor 报价地址：resolver 输入里除 manifest / 报价外的全部。 */
export type FundingCapabilityGates = Omit<FundingCapabilityInput, "manifest" | "quotes"> & {
  readonly vendorApiUrl: string;
};

/** capability 发布门：全部从传入的平台 runtime NetworkConfig 读（`@sigla/funds/testing` 的替身复用同一份）。 */
export function fundingCapabilityGates(
  config: NetworkConfig,
  direction: FundingDirection,
  routes: readonly FundingRoute[],
  account: string | null,
): FundingCapabilityGates {
  const network = config.getCurrentNetwork();
  return {
    direction,
    routes,
    authorization: config.getFundingVendorAuthorization(),
    // Unit 提现签名活路径网络闸（mainnet 在 testnet 真跑留证前 fail closed，SIGLA-877/878）。
    unitWithdrawEnabled: config.isUnitWithdrawEnabled(),
    // USDT 兑换充值发布门（仅 mainnet + 放量前白名单，SIGLA-879/880）；不接线 = fail closed。
    usdtSwapRelease: {
      networkEnabled: config.isUsdtSwapEnabled(),
      allowlist: config.getUsdtSwapAllowlist(),
      account,
    },
    launchAssets: config.getFundingLaunchAssets(),
    network,
    vendorApiUrl: getUnitVendorConfig(network).apiUrl,
  };
}

/** 选择态本身：持有资产 / capability 选择 state，派生交给 `selectFundingCapability`。 */
export function useFundingCapabilitySelectionState(
  reads: FundingCapabilityReads,
  requestedCoin: string | null = null,
): FundingCapabilitySelection {
  const currentNetwork = useCurrentNetwork();
  const [assetSymbol, setAssetSymbol] = useState<string | null>(() =>
    requestedCoin === null ? null : fundingAssetForCoin(requestedCoin, currentNetwork),
  );
  // capability.id 覆盖 FundingRouteId（USDC）与 manifest entry id（Unit 等 vendor 族）两族标识。
  const [capabilityId, setCapabilityId] = useState<string | null>(null);

  return {
    ...selectFundingCapability({ ...reads, assetSymbol, capabilityId }),
    selectAsset: (symbol: string) => {
      // 换资产 = 换执行族，上一族的 capability/route 选择不许跟过来。
      setCapabilityId(null);
      setAssetSymbol(symbol);
    },
    selectCapability: setCapabilityId,
    selectRoute: setCapabilityId,
  };
}
