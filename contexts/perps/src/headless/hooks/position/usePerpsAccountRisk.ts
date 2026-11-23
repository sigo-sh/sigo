import type { Address, MarketDataDemand } from "@sigla/shared-kernel";

import type { PerpsDexAccountRisk } from "../../../domain/entities/PerpsAccountRiskSlice";
import { usePerpDexMultiverse } from "../market-data/universe/usePerpDexMultiverse";
import { useDisplayStore } from "../market-data/useDisplaySelection";
import { useAllDexsClearinghouseStore } from "./allDexsClearinghouseStore";
import { joinCollateralTokens } from "./joinCollateralTokens";

export interface PerpsAccountRiskRead {
  readonly data: ReadonlyArray<PerpsDexAccountRisk> | undefined;
  readonly isLoading: boolean;
  readonly isError: boolean;
  /** 重取本读的失败来源（DEX 名单 query）；账户风险帧本身由 WS 推送，重连即自愈。 */
  readonly refetch: () => Promise<void>;
}

/**
 * 所有 Perp DEX 的实时账户风险 Published Language。
 *
 * 帧来自按地址共享的 feed store（{@link useAllDexsClearinghouseStore}，数据需求与展示需求两根轴分开，
 * ADR-0130 决策 2）。
 */
export function usePerpsAccountRisk(
  user: Address | undefined,
  demand: MarketDataDemand,
): PerpsAccountRiskRead {
  const multiverse = usePerpDexMultiverse();
  const store = useAllDexsClearinghouseStore(user, demand);
  const currentDexes = useDisplayStore(store, (state) => state.risk, demand.display);

  const collateralTokens = multiverse.data?.collateralTokens;
  // 🔴 collateral 投影 fail-closed：DEX 名单本身不完整时（perpDexs 走了 fail-soft 兜底，
  // 或同序断裂）map 会缩小，`every(...)` 就会在主 DEX 帧一到就判 true，把残缺聚合当完整
  // 发布——portfolio 会少算全部 HIP-3 DEX。名单不完整 ≠ 名单齐了，必须显式与上这一条。
  const dexRosterIncomplete = multiverse.data !== undefined && !multiverse.data.dexRosterComplete;
  // 名单不完整映射到 isError 而非 isLoading：与合并前的可观测行为逐字一致（旧实现不 catch，
  // perpDexs 挂了就是 query error），而 429 在 web 壳不重试，映射成 loading 会变永久转圈。
  const isError = multiverse.isError || dexRosterIncomplete;

  const hasAllKnownDexes =
    currentDexes !== undefined &&
    collateralTokens !== undefined &&
    !dexRosterIncomplete &&
    [...collateralTokens.keys()].every((dex) =>
      currentDexes.some((candidate) => candidate.dex === dex),
    );
  const data =
    !hasAllKnownDexes || currentDexes === undefined || collateralTokens === undefined
      ? undefined
      : joinCollateralTokens(currentDexes, collateralTokens);

  return {
    data,
    isLoading:
      user !== undefined &&
      !isError &&
      (currentDexes === undefined || collateralTokens === undefined),
    isError,
    refetch: async () => {
      await multiverse.refetch();
    },
  };
}
