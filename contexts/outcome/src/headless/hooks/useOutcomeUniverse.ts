import { useEffect, useMemo } from "react";

import type { MarketDataDemand } from "@sigla/shared-kernel";

import { outcomeVenues } from "../../domain/calculators/outcomeVenue";
import { isOutcomeCoin, type OutcomeBrowseMarket } from "../../domain/entities/OutcomeQuestion";
import {
  projectOutcomeBrowseMarkets,
  type OutcomeMarketDataDto,
} from "../../infrastructure/outcomeUniverseDto";
import { useOutcomeRuntime } from "../providers/outcomeRuntimeSlot";
import { useDisplayStore } from "./useDisplaySelection";
import { useOutcomeMetaRead } from "./useOutcomeCatalog";

const EMPTY: ReadonlyArray<OutcomeBrowseMarket> = [];

/** allMids 全量 map 里只留 outcome coin 子集；喂 `useShallow`，子集内容不变就保持引用。 */
export function outcomeMidsOf(
  mids: Readonly<Record<string, string>>,
): Readonly<Record<string, string>> {
  const result: Record<string, string> = {};
  for (const [coin, px] of Object.entries(mids)) {
    if (isOutcomeCoin(coin)) result[coin] = px;
  }
  return result;
}

/**
 * outcome 浏览 universe = 两条读的 join（SIGLA-1153）：
 *   - meta（`["outcome","meta",network]`，慢变，mobile 可落盘）：市场名单 / 标题 / 分类；
 *   - 实时市场数据（不落盘）：概率 / 24h 量 / OI 的输入（`ctxsFeed`，`spotAssetCtxs` WS，
 *     ~15s 一帧）+ 持仓估值用的 allMids 原值（`midsFeed`，与详情页共享同一订阅）——两条都
 *     是 outcome runtime 既有的全局 feed，SIGLA-1360 把浏览页接上去，取代 REST 30s 轮询。
 *
 * 🔴 两个就绪位语义分开：只读标题 / 分类 / 搜索 / 详情 meta 的消费方等 `isReady`；读 `yesChance` /
 * `yesMarkPx` / `volume24h` / `openInterest` 做估值或展示的消费方必须等 `isMarketDataReady`——
 * live 未到时这些字段是 `undefined`（加载占位），不是 0。
 */
export function useOutcomeUniverse(demand: MarketDataDemand): {
  readonly markets: ReadonlyArray<OutcomeBrowseMarket>;
  /** 在架市场出现过的 Venue（去重升序，对齐官方 Deployer 下拉）；口径见 `outcomeVenues`。 */
  readonly venues: ReadonlyArray<string>;
  /** meta 首次加载中且未失败过（冷启 meta 已从落盘恢复时为 false；SIGLA-1359：失败后不回退为此态，避免与错误态来回切）。 */
  readonly isLoading: boolean;
  /** meta 无数据且失败过（含后台 `refetchInterval` 重试期间）。实时市场数据改走 WS feed 后无独立错误态——同 `MidsFeed` 等既有 feed，连不上时停在加载态而非报错，见 hook 内注释。 */
  readonly isError: boolean;
  /** meta 已有成功快照：名单 / 标题 / 分类就位。 */
  readonly isReady: boolean;
  /** 实时市场数据（`ctxsFeed` + outcome mids 子集）还没收到过首帧。 */
  readonly isMarketDataLoading: boolean;
  /** 实时市场数据两路都已收到过首帧：概率 / 量 / OI / mid 就位。 */
  readonly isMarketDataReady: boolean;
  readonly refetch: () => Promise<void>;
} {
  const runtime = useOutcomeRuntime();
  const { meta, isLoading, isError, isReady, refetch } = useOutcomeMetaRead(demand);

  // 实时市场数据两条都是 outcome runtime 既有的全局 feed，按 demand 的 data 轴 retain/release，
  // display 轴决定合帧要不要推给 store（ADR-0115）。数据持有与展示持有分两个 effect：display 进
  // 同一个 effect 的依赖会让翻转时 refs 瞬间归零、WS 退订重订（SIGLA-1444）。
  const { ctxsFeed, midsFeed } = runtime;
  const { data, display } = demand;
  useEffect(() => (data ? ctxsFeed.retain({ display: false }) : undefined), [ctxsFeed, data]);
  useEffect(() => (data && display ? ctxsFeed.retain() : undefined), [ctxsFeed, data, display]);
  const ctxs = useDisplayStore(ctxsFeed.store, (s) => s.ctxs, demand.display);
  useEffect(() => (data ? midsFeed.retain({ display: false }) : undefined), [midsFeed, data]);
  useEffect(() => (data && display ? midsFeed.retain() : undefined), [midsFeed, data, display]);
  const outcomeMids = useDisplayStore(midsFeed.store, (s) => outcomeMidsOf(s.mids), demand.display);

  // `MidsFeed` 是跨 context 共享原语，没有「本次订阅还没收到过帧」这个显式信号（初始值恒为
  // `{}`，与「收到过但 outcome coin 子集为空」无法区分）。两网 outcome coin 常年数百个，连上
  // 后这个子集不会合法地长期为空——用它非空做就绪的启发式替代，不改 MidsFeed 本身（避免牵连
  // perps/spot 的既有消费方）。
  const midsReady = Object.keys(outcomeMids).length > 0;
  const isMarketDataReady = ctxs !== undefined && midsReady;
  // 按（ctxs, outcomeMids）两个引用 join 成稳定的 live DTO：两者任一不变时 `live` 引用不变，
  // `projectOutcomeBrowseMarkets` 的 WeakMap 缓存才按引用生效，不被「每次渲染都是新对象」打穿。
  const live: OutcomeMarketDataDto | undefined = useMemo(() => {
    if (ctxs === undefined) return undefined;
    return { mids: outcomeMids, assetCtxs: [...ctxs.values()] };
  }, [ctxs, outcomeMids]);

  // 投影按 DTO 引用记忆化：meta 不变则静态部分不重算，live 换新只重建叠加层。
  const markets = meta === undefined ? EMPTY : projectOutcomeBrowseMarkets(meta, live);
  return {
    markets,
    venues: outcomeVenues(markets),
    isLoading,
    isError,
    isReady,
    isMarketDataLoading: !isMarketDataReady,
    isMarketDataReady,
    refetch,
  };
}
