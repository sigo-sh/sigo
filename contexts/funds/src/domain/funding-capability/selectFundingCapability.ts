/**
 * selectFundingCapability —— Deposit / Withdraw capability 选择态的纯派生（两壳共用 hook 的读模型）。
 *
 * 入参是已发布 capability、执行 route 配置、两个在途标志与用户（或入口预选）的选择；出参是壳渲染
 * 所需的全部派生：资产选项 / 选中资产 / capability / route 与三个状态位。hook
 * （`useFundingCapabilitySelection`）只持有选择 state 并调用本函数，不再自己算。
 *
 * 执行仍绑在既有 `FundingRoute` 上（USDC）：Unit 等 vendor 资产（form=address）本就没有 route，
 * `route` 落到 `configuredRoutes` 的默认 USDC route，纯粹是占位值，只喂给 USDC 专属 amount-form
 * 下游 hook——壳必须先按 `capability.form` 分叉，address / swap 分支绝不能把这个 route 当真去执行。
 */
import { getDefaultFundingRoute, type FundingRoute } from "../FundingRoute";
import {
  fundingCapabilitiesForAsset,
  fundingCapabilityAssets,
  type FundingCapability,
} from "./FundingCapability";

/** 资产选择的一项：符号 + 该资产下已发布的全部 capability（网络副标 / 提现余额的数据源）。 */
export interface FundingAssetOption {
  readonly symbol: string;
  readonly capabilities: readonly FundingCapability[];
}

export interface FundingCapabilitySelectionInput {
  readonly published: readonly FundingCapability[];
  /** 当前方向下已配置的 USDC 执行 route（`getFundingRoutes`）——无可发布 route 时的占位来源。 */
  readonly configuredRoutes: readonly FundingRoute[];
  /** vendor 报价仍在读——vendor 能力尚未定案。 */
  readonly isVendorPending: boolean;
  /** usdcRouting 已读回（否则 `configuredRoutes` 是 Legacy 占位）。 */
  readonly isUsdcRoutingFetched: boolean;
  /** 用户选中（或入口预选）的资产符号；null = 未选，取首项。 */
  readonly assetSymbol: string | null;
  /** 用户选中的 capability id（覆盖 FundingRouteId 与 manifest entry id 两族）；null = 取首项。 */
  readonly capabilityId: string | null;
}

export interface ResolvedFundingCapabilitySelection {
  readonly assetOptions: readonly FundingAssetOption[];
  /** 当前选中资产符号；发布集合为空时为 `""`。 */
  readonly asset: string;
  /** 当前资产下已发布的全部 capability（BTC 等 vendor 资产通常只有一条）。 */
  readonly capabilities: readonly FundingCapability[];
  /** 当前选中的 capability——壳按 `form` 分叉渲染（amount / address / swap）。 */
  readonly capability: FundingCapability | null;
  /** 当前资产下可选的执行 route（USDC Network 选择）。 */
  readonly routes: readonly FundingRoute[];
  readonly route: FundingRoute;
  /** 当前资产没有任何已发布 capability ⇒ 壳必须显示不可用态，不得渲染表单。 */
  readonly isUnavailable: boolean;
  /**
   * 请求的资产还等 vendor 报价才知道发不发布 ⇒ 壳显示加载态，不先铺 USDC 表单再跳到请求资产。
   */
  readonly isRequestedAssetPending: boolean;
  /**
   * USDC route 还停在 `useUsdcRouting` 的 Legacy 占位上（真实读未回）——此时 `route` 可能是错的，
   * 壳必须渲染骨架、不得启动任何执行（自动桥会按占位 route 走错桥，SIGLA-920）。vendor 资产不依赖它。
   */
  readonly isRouteResolving: boolean;
}

export function selectFundingCapability({
  published,
  configuredRoutes,
  isVendorPending,
  isUsdcRoutingFetched,
  assetSymbol,
  capabilityId,
}: FundingCapabilitySelectionInput): ResolvedFundingCapabilitySelection {
  const assetOptions = fundingCapabilityAssets(published).map((symbol) => ({
    symbol,
    capabilities: fundingCapabilitiesForAsset(published, symbol),
  }));
  // 选中资产恒取自已发布集合：上游能力漂移导致原选中项消失时回落首项（fail closed）。
  const selectedOption =
    assetOptions.find((option) => option.symbol === assetSymbol) ?? assetOptions[0];
  const selectedAsset = selectedOption?.symbol;
  const capabilities = selectedOption?.capabilities ?? [];
  const capability =
    capabilities.find((candidate) => candidate.id === capabilityId) ?? capabilities[0] ?? null;

  const capabilityRoutes = capabilities
    .map((candidate) => candidate.route)
    .filter((route): route is FundingRoute => route !== null);

  // 无可发布 route 时仍需给下游 hook 一个合法 route（hook 不能条件调用），见文件头占位说明。
  const routes = capabilityRoutes.length > 0 ? capabilityRoutes : configuredRoutes;
  const route = capability?.route ?? getDefaultFundingRoute(routes);

  return {
    assetOptions,
    asset: selectedAsset ?? "",
    capabilities,
    capability,
    routes,
    route,
    // vendor 报价还在路上时不算「不可用」——否则会先闪一下不可用态再变回表单。
    isUnavailable: !isVendorPending && (assetOptions.length === 0 || capabilities.length === 0),
    isRequestedAssetPending:
      isVendorPending && assetSymbol !== null && selectedAsset !== assetSymbol,
    isRouteResolving: !isUsdcRoutingFetched && capability?.route != null,
  };
}
