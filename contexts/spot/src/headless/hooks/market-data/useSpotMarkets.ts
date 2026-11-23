/**
 * useSpotMarkets — spot 市场元数据列表（60s 轮询，纯元数据）。
 * ctx 行情数据由 SpotAssetCtxFeed（activeSpotAssetCtx WS）和 MidsFeed（allMids WS）实时驱动，
 * 不再从此 hook 返回。见 ADR-0030。
 *
 * 缓存单元是 wire DTO（JSON 往返安全，mobile 冷启可持久化恢复），key 维度是 `network` 而不是
 * repository 实例；实体经 `select` 交给按 DTO 引用记忆化的投影（ADR-0169）。
 */
import { useQuery } from "@tanstack/react-query";

import { demandQueryGates, type MarketDataDemand } from "@sigla/shared-kernel";

import type { SpotMarket } from "../../../domain/entities/SpotMarket";
import {
  projectSpotMetadata,
  type SpotTokenMetadata,
} from "../../../infrastructure/catalog/spotMetadataDto";
import { useSpotRuntime } from "../../providers/spotRuntimeSlot";

const EMPTY_MARKETS: ReadonlyArray<SpotMarket> = [];
const EMPTY_TOKENS: ReadonlyArray<SpotTokenMetadata> = [];
const EMPTY_WEI_DECIMALS: ReadonlyMap<number, number> = new Map();

export function useSpotMarkets(demand: MarketDataDemand): {
  readonly markets: ReadonlyArray<SpotMarket>;
  readonly tokenWeiDecimals: ReadonlyMap<number, number>;
  readonly tokens: ReadonlyArray<SpotTokenMetadata>;
  readonly isLoading: boolean;
  readonly isError: boolean;
  /**
   * 已有成功快照（`query.data !== undefined`）。失败后 `isLoading` 同样是 false，
   * 故不能用 `!isLoading` 代替——市场是账户历史行的**联表输入**，join 不上的行会被整条丢掉，
   * 消费方分不清「市场没到导致零行」与「真的零行」（SIGLA-519 口径）。
   */
  readonly isReady: boolean;
  readonly refetch: () => void;
} {
  const runtime = useSpotRuntime();
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- runtime 与网络同寿（ADR-0019），repository 实例由 network 唯一决定，不进 key（ADR-0169）
  const query = useQuery({
    queryKey: ["spot", "markets", runtime.network],
    queryFn: () => runtime.info.getSpotMetadataDto(),
    select: projectSpotMetadata,
    ...demandQueryGates(demand, true),
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
  return {
    markets: query.data?.markets ?? EMPTY_MARKETS,
    tokens: query.data?.tokens ?? EMPTY_TOKENS,
    tokenWeiDecimals: query.data?.tokenWeiDecimals ?? EMPTY_WEI_DECIMALS,
    isLoading: query.isLoading,
    isError: query.isError,
    isReady: query.data !== undefined,
    refetch: () => {
      void query.refetch();
    },
  };
}
