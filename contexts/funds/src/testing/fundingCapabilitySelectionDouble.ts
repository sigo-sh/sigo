/**
 * useFundingCapabilitySelection 的测试替身：**真**选择态 + 假读集，不发 usdcRouting /info 与
 * vendor 报价请求。壳测试在 `@sigla/funds` 包根 mock 里用它顶替 `useFundingCapabilitySelection`，
 * 只控制读集（已发布集合、两个在途标志、usdcRouting 结果），不在壳测试里复刻选择逻辑。
 */
import { usePlatformRuntime } from "@sigla/runtime-registry";

import type {
  FundingCapability,
  FundingDirection,
} from "../domain/funding-capability/FundingCapability";
import { resolveFundingCapabilities } from "../domain/funding-capability/resolveFundingCapabilities";
import { getFundingRoutes } from "../domain/FundingRoute";
import { defaultUsdcRouting, type UsdcRouting } from "../domain/usdcRouting";
import {
  fundingCapabilityGates,
  useFundingCapabilitySelectionState,
  type FundingCapabilitySelection,
  type UseFundingCapabilitySelectionOptions,
} from "../headless/hooks/useFundingCapabilitySelection";

export interface FundingCapabilityReadsDouble {
  /** 缺省 / null = 真实 resolver（manifest 空、无报价 ⇒ 只发布 first-party USDC route）。 */
  readonly published?: readonly FundingCapability[] | null;
  readonly isVendorPending?: boolean;
  /** 缺省 true。 */
  readonly isUsdcRoutingFetched?: boolean;
  /** 缺省 = 当前网络的 Legacy 占位（`defaultUsdcRouting`）。 */
  readonly usdcRouting?: UsdcRouting;
}

export function useFundingCapabilitySelectionDouble(
  direction: FundingDirection,
  options: UseFundingCapabilitySelectionOptions,
  reads: FundingCapabilityReadsDouble,
): FundingCapabilitySelection {
  const { network } = usePlatformRuntime();
  const configuredRoutes = getFundingRoutes(
    network,
    direction,
    reads.usdcRouting ?? defaultUsdcRouting(network),
    options.hyperEvmUsdcAsset ?? null,
  );
  const published =
    reads.published ??
    resolveFundingCapabilities({
      ...fundingCapabilityGates(network, direction, configuredRoutes, options.account ?? null),
      manifest: [],
      quotes: null,
    }).published;
  return useFundingCapabilitySelectionState(
    {
      configuredRoutes,
      published,
      isVendorPending: reads.isVendorPending ?? false,
      isUsdcRoutingFetched: reads.isUsdcRoutingFetched ?? true,
    },
    options.requestedCoin ?? null,
  );
}
