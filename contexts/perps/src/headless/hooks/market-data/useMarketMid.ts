/**
 * Perps 读切片 hooks（ui 层）。
 * - `usePerpMarket`：经 React Query 取 PerpMarket 读投影（meta，缓存）
 * - `useMarketMid`：行情层叶子直订（ADR-0015）——`MidsFeed` rAF 合帧后 per-coin
 *   selector 切片，只有自己 coin 的 mid 变化才重渲；retain/release 管 WS 生命周期
 */
import { useEffect, useMemo } from "react";

import type { MarketDataDemand } from "@sigla/shared-kernel";

import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";
import { usePerpDexMultiverse } from "./universe/usePerpDexMultiverse";
import { useDisplayStore } from "./useDisplaySelection";

/**
 * perp 市场读投影的发布形状。
 *
 * 除市场本体外还发布读状态：市场是**联表输入**——账户历史行按 coin join 市场，join 不上的行
 * 会被整条丢掉。消费方若只拿到 `markets` 数组，就分不清「市场没到导致零行」与「真的零行」
 * （SIGLA-519）。`refetch` 让消费方能定向重取这一条来源。
 */
export interface PerpMarketsRead {
  readonly markets: ReadonlyArray<PerpMarket>;
  readonly isLoading: boolean;
  readonly isError: boolean;
  /** 已有成功快照。失败后 `isLoading` 同样是 false，故不能用 `!isLoading` 代替。 */
  readonly isReady: boolean;
  readonly refetch: () => Promise<unknown>;
}

/**
 * 全 multiverse 读投影（{@link usePerpDexMultiverse} 那一次取数的市场投影；ADR-0107）。
 * 含全部 builder-deployed（HIP-3）DEX 的市场——只有明确要跨 DEX 的面（选择器 hip-3 /
 * tradfi / preLaunch tab、Markets 全市场列表）才该用它。其余默认视图用
 * {@link usePerpMarkets}。
 */
export function useAllPerpMarkets(): PerpMarketsRead {
  const { data, isLoading, isError, refetch } = usePerpDexMultiverse();
  // `isReady` 取 `data !== undefined` 而不是 `!isLoading`：失败后 isLoading 也是 false，
  // 但市场投影仍是空的——两者混同会让下游把「市场没到」当成「市场为空」。
  return { markets: data?.markets ?? [], isLoading, isError, isReady: data !== undefined, refetch };
}

/**
 * 主 DEX 的 perp universe 读投影（默认视图）。
 *
 * 与 {@link useAllPerpMarkets} 共用同一份查询缓存，只多一层 `perpDex === null` 过滤：
 * 明确限定主 DEX 的列表、持仓与收藏条不该因 multiverse 扩容混入 `xyz:NVDA`；Trade / Chart
 * 的 active market lookup 则经 {@link usePerpMarket} 解析全 multiverse。
 */
export function usePerpMarkets(): PerpMarketsRead {
  const { markets, ...status } = useAllPerpMarkets();
  const mainDexMarkets = useMemo(() => markets.filter((m) => m.perpDex === null), [markets]);
  return { markets: mainDexMarkets, ...status };
}

/** 取单个 canonical coin 的 PerpMarket 读投影（含 HIP-3，复用 multiverse 查询缓存）。 */
export function usePerpMarket(coin: string): PerpMarket | undefined {
  const { markets } = useAllPerpMarkets();
  return markets.find((m) => m.coin === coin);
}

/**
 * 订阅单个 coin 的实时盘口 mid（行情层 MidsFeed 叶子直订）。
 * 切 coin 串台结构性不可能：selector 按当前 coin 从全量 map 取值，要么立即拿到
 * 新 coin 的正确价格、要么 undefined，绝不会把旧 coin 价格交给新 market 格式化
 * （旧 useState 实现需手动重置的场景已被消除）。
 *
 * `dex`：builder-deployed（HIP-3）coin 必传其 `PerpMarket.perpDex`——主 DEX 的
 * `allMids` 推送结构性不含这些 coin（SIGLA-1224），缺省（`undefined`/`null`）即主 DEX。
 */
export function useMarketMid(
  coin: string | undefined,
  demand: MarketDataDemand,
  dex?: string | null,
): string | undefined {
  const runtime = usePerpsRuntime();
  const feed = dex == null ? runtime.mids : runtime.dexMids(dex);
  // retain/release：首个订阅者开 WS、末个关停——同步外部系统生命周期。
  // mids 是全量 map 单订阅（非 per-coin），coin 未解析时只是取不到值，无需跳过 retain。
  // 数据需求与展示需求分开：refs 归零会把整张 map 清空，被 sheet 盖一下就丢参考价。
  // 两份持有分两个 effect：display 塞进同一个 effect 的依赖，翻转时先 cleanup 再 retain，
  // 唯一持有者会让 refs 瞬间归零、WS 退订重订。被盖满时只撤展示持有，停往展示 store 合帧。
  const { display, data } = demand;
  useEffect(() => (data ? feed.retain({ display: false }) : undefined), [feed, data]);
  useEffect(() => (data && display ? feed.retain() : undefined), [feed, data, display]);
  return useDisplayStore(
    feed.store,
    (s) => (coin === undefined ? undefined : s.mids[coin]),
    display,
  );
}
