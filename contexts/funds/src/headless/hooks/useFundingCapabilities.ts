/**
 * useFundingCapabilities — 弹窗可用资金能力的唯一读入口（SIGLA-294 AC3）。
 *
 * 平台中立：两壳都消费同一份 capability 投影，各自决定怎么渲染 `form`（amount / address / swap）。
 * vendor 未授权时**一次网络请求都不发**（`enabled: false`），报价读失败也只会让 vendor 能力
 * 落进 `rejected`，既有 USDC route 不受影响。
 */
import { useQuery } from "@tanstack/react-query";

import type { Network } from "@sigla/shared-kernel";

import type {
  FundingCapabilityResolution,
  FundingDirection,
} from "../../domain/funding-capability/FundingCapability";
import {
  FUNDING_CAPABILITY_MANIFEST,
  type FundingCapabilityManifestEntry,
} from "../../domain/funding-capability/fundingCapabilityManifest";
import {
  resolveFundingCapabilities,
  type FundingVendorAuthorization,
  type FundingVendorQuotes,
  type UsdtSwapRelease,
} from "../../domain/funding-capability/resolveFundingCapabilities";
import type { FundingRoute } from "../../domain/FundingRoute";
import { useFundsIo } from "../providers/fundsIo";

export interface UseFundingCapabilitiesOptions {
  readonly direction: FundingDirection;
  readonly routes: readonly FundingRoute[];
  readonly authorization: FundingVendorAuthorization;
  /**
   * Unit 提现签名活路径网络闸（平台 runtime NetworkConfig 的 `isUnitWithdrawEnabled()`）——deposit 方向的调用方
   * 可忽略（manifest 里不会有 unit-withdraw 条目参与该轮判定）。缺省 `false`：调用方必须显式
   * 传入，避免遗漏接线时静默放行 mainnet（SIGLA-876 AC5）。
   */
  readonly unitWithdrawEnabled?: boolean;
  /** 当前 HL 网络（平台 runtime NetworkConfig 的 `getCurrentNetwork()`）——Unit wrapped token 逐网络解析（SIGLA-924）。 */
  readonly network: Network;
  /**
   * USDT 兑换充值发布门（`isUsdtSwapEnabled` + 白名单 + 当前 master 地址，SIGLA-879）。
   * 缺省全关：调用方不接线即不发布 USDT。
   */
  readonly usdtSwapRelease?: UsdtSwapRelease;
  /** 首发资产范围（平台 runtime NetworkConfig 的 `getFundingLaunchAssets()`）；`null` = 全开（SIGLA-961）。 */
  readonly launchAssets: readonly string[] | null;
  /** vendor API base URL（`getHyperUnitConfiguration().apiUrl`）。 */
  readonly vendorApiUrl: string;
  /** 覆盖已批准 manifest（测试 / 分环境用）；默认取生产清单。 */
  readonly manifest?: readonly FundingCapabilityManifestEntry[];
  readonly enabled?: boolean;
}

export interface UseFundingCapabilitiesResult extends FundingCapabilityResolution {
  /** vendor 报价仍在读——此时 vendor 能力尚未定案，壳不得抢先展示。 */
  readonly isVendorPending: boolean;
}

export function useFundingCapabilities(
  options: UseFundingCapabilitiesOptions,
): UseFundingCapabilitiesResult {
  const io = useFundsIo();
  const {
    direction,
    routes,
    authorization,
    unitWithdrawEnabled = false,
    network,
    usdtSwapRelease,
    launchAssets,
    vendorApiUrl,
    manifest = FUNDING_CAPABILITY_MANIFEST,
    enabled = true,
  } = options;

  // 未授权 = 不查 vendor。授权但 manifest 为空同样没有查的理由。本查询只服务 Unit 族——
  // usdt-swap 的报价按金额在表单阶段取（LI.FI），不读 Unit 报价表。
  const vendorEnabled = enabled && manifest.length > 0 && authorization.unit;

  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- io 是 FundsRuntime 注入的页面常量（同 network），不参与缓存身份
  const quotes = useQuery<FundingVendorQuotes, Error>({
    queryKey: ["funding-vendor-quotes", vendorApiUrl],
    queryFn: () => io.readUnitVendorQuotes(vendorApiUrl),
    enabled: vendorEnabled,
    staleTime: 60_000,
  });

  const quotesData = vendorEnabled ? (quotes.data ?? null) : null;

  const resolution = resolveFundingCapabilities({
    direction,
    authorization,
    unitWithdrawEnabled,
    network,
    ...(usdtSwapRelease === undefined ? {} : { usdtSwapRelease }),
    launchAssets,
    routes,
    manifest,
    quotes: quotesData,
  });

  return { ...resolution, isVendorPending: vendorEnabled && quotes.isPending };
}
