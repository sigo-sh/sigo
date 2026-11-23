import type { Address, FeedFreshness, MarketDataDemand } from "@sigla/shared-kernel";

import type { PerpsDexPositions } from "../../../domain/entities/PerpsDexPositions";
import { dexFreshnessOf } from "../../../infrastructure/all-dexs-clearinghouse/allDexsClearinghouseFeed";
import { usePerpDexMultiverse } from "../market-data/universe/usePerpDexMultiverse";
import { useDisplayStore } from "../market-data/useDisplaySelection";
import { useAllDexsClearinghouseStore } from "./allDexsClearinghouseStore";
import { joinCollateralTokens } from "./joinCollateralTokens";

export interface PerpsDexPositionsRead {
  /** 有持仓的 DEX（主 DEX + HIP-3）；`undefined` = 首帧未到。 */
  readonly data: ReadonlyArray<PerpsDexPositions> | undefined;
  readonly isLoading: boolean;
  /**
   * 逐 DEX 新鲜度（ADR-0324）：`perpDex` 传 `PerpMarket.perpDex`（主 DEX 为 `null`）。
   * `fresh` = WS 在推，或最近一轮 HTTP 兜底查到了该 DEX；`stale` / `lost` 时该 DEX 的持仓是最后一帧或不可信。
   * 与 feed 级推送流新鲜度是两个维度（HTTP 兜底期间 feed 级仍 `stale`、该 DEX 可 `fresh`）。
   */
  readonly freshnessOfDex: (perpDex: string | null) => FeedFreshness;
}

const EMPTY_COLLATERAL_TOKENS: ReadonlyMap<string, number | undefined> = new Map();

/**
 * 全部 Perp DEX 的实时持仓 Published Language（SIGLA-910）。
 *
 * 数据源是 WS `allDexsClearinghouseState`（一条订阅覆盖全部 DEX，
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions），
 * 与 {@link usePerpsAccountRisk} 共用同一份按地址共享的 feed store（SIGLA-1443：晚挂载即同步读到最新帧）。主 DEX 的 `useAccountSummary` 只读
 * `clearinghouseState` 默认 dex（"Defaults to the empty string which represents the first perp dex"，
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals），
 * 看不到 HIP-3 持仓，故持仓全集走这里。
 *
 * 与风险读不同，这里**不**等 DEX 名单齐才发布：持仓行逐 DEX 独立，名单只供抵押币符号——
 * 名单没到 / 不完整时 `collateralToken` 为 `undefined`，展示侧降级不显示单位即可。
 */
export function usePerpsDexPositions(
  user: Address | undefined,
  demand: MarketDataDemand,
): PerpsDexPositionsRead {
  const multiverse = usePerpDexMultiverse();
  const store = useAllDexsClearinghouseStore(user, demand);
  const dexes = useDisplayStore(store, (state) => state.positions, demand.display);
  // 逐 DEX 态只由这三个字段决定：各自细粒度订阅（值 / 引用稳定），持仓帧不触发新鲜度读口变化，
  // 下面的 `freshnessOfDex` 闭包也只随它们重建——壳把它放进 Context 时行不会因每帧持仓推送全量重渲。
  const freshness = useDisplayStore(store, (state) => state.freshness, demand.display);
  const freshnessByDex = useDisplayStore(store, (state) => state.freshnessByDex, demand.display);
  const isError = useDisplayStore(store, (state) => state.isError, demand.display);
  const collateralTokens = multiverse.data?.collateralTokens ?? EMPTY_COLLATERAL_TOKENS;

  return {
    data: dexes === undefined ? undefined : joinCollateralTokens(dexes, collateralTokens),
    // 数据需求关着时不订阅、永远等不到帧——那不叫加载中（同 React Query disabled 口径）。
    isLoading: user !== undefined && demand.data && dexes === undefined,
    freshnessOfDex: (perpDex) =>
      dexFreshnessOf({ freshness, freshnessByDex, isError }, perpDex ?? ""),
  };
}
