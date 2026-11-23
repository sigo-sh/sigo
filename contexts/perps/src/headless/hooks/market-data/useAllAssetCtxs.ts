/**
 * useAllAssetCtxs —— 全部 perp dex 的实时 ctx 快照（coin → AssetCtx，ADR-0152）。
 *
 * 数据源是 WS `allDexsAssetCtxs` 单订阅（约 15s 一帧全量，共享连接），ctx 按 dex 名 + 下标与
 * `allPerpMetas` 的 universe 缓存 join——meta 不再随 ctx 反复下载。供全市场表（mobile 市场列表 /
 * web 选择器 / 收藏条）排序与展示。
 *
 * - 只在 `demand.data` 时 retain；失焦即退订但保留最后一份快照，回前台先显示它（ADR-0130 / ADR-0149）。
 * - 被 sheet 盖满（`display=false`）时帧只进接收层、不往展示 store 合帧，WS 不退订。
 * - 没有 HTTP 首屏兜底和断线降级：首帧约 190ms，重连由 transport 负责。
 * - 某 dex 下标错位（新上币、meta 缓存落后）时丢弃该 dex 本帧，并在错位持续期间按退避重取 multiverse
 *   直到对齐：重取仍回旧表或失败都不算终止（SIGLA-911）。重取按时钟退避、不逐帧触发，避免 HL 两侧缓存
 *   短暂不一致时打出重取风暴；失焦即停。
 */
import { useEffect } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";

import type { MarketDataDemand } from "@sigla/shared-kernel";

import type { AssetCtx } from "../../../domain/entities/AssetCtx";
import { joinAllDexsAssetCtxs } from "../../../infrastructure/realtime/allDexsAssetCtxs";
import { ALL_ASSET_CTXS_KEY } from "../../../infrastructure/realtime/marketDataFeeds";
import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";
import { PERP_DEX_MULTIVERSE_KEY, usePerpDexMultiverse } from "./universe/usePerpDexMultiverse";
import { useDisplayStore } from "./useDisplaySelection";

const EMPTY: ReadonlyMap<string, AssetCtx> = new Map();
const NO_MISALIGNED: ReadonlyArray<string> = [];
/** 错位重取退避：5s 起翻倍，封顶 60s（与 multiverse staleTime 同档，持续错位时每分钟至多一次）。 */
const MISALIGNED_REFETCH_MIN_MS = 5_000;
const MISALIGNED_REFETCH_MAX_MS = 60_000;

function misalignedRefetchDelay(attempt: number): number {
  return Math.min(MISALIGNED_REFETCH_MIN_MS * 2 ** attempt, MISALIGNED_REFETCH_MAX_MS);
}

/**
 * `cancelRefetch: false`：多个消费方的退避循环撞上在途请求时复用它，不互相取消。各消费方各跑一条循环，
 * 挂载时刻不同会错开相位——持续错位时至多「消费方数 × 每分钟一次」，与帧数无关。
 */
function refetchMultiverse(queryClient: QueryClient): void {
  void queryClient.refetchQueries(
    { queryKey: PERP_DEX_MULTIVERSE_KEY, type: "active" },
    { cancelRefetch: false },
  );
}

export function useAllAssetCtxs(demand: MarketDataDemand): ReadonlyMap<string, AssetCtx> {
  const feed = usePerpsRuntime().allAssetCtxs;
  const queryClient = useQueryClient();
  const { display, data } = demand;
  // 数据持有与展示持有分两个 effect（同 useMarketMid）：display 塞进同一个 effect 的依赖，翻转时先
  // cleanup 再 retain，唯一持有者会让 refs 瞬间归零、WS 退订重订。被盖满时只撤展示持有，停往展示 store 合帧。
  useEffect(
    () => (data ? feed.retain(ALL_ASSET_CTXS_KEY, { display: false }) : undefined),
    [feed, data],
  );
  useEffect(
    () => (data && display ? feed.retain(ALL_ASSET_CTXS_KEY) : undefined),
    [feed, data, display],
  );
  const frame = useDisplayStore(feed.storeFor(ALL_ASSET_CTXS_KEY), (s) => s.frame, display);
  const universeCoinsByDex = usePerpDexMultiverse().data?.universeCoinsByDex;

  const joined =
    frame === undefined || universeCoinsByDex === undefined
      ? undefined
      : joinAllDexsAssetCtxs(frame, universeCoinsByDex);
  const misalignedKey = (joined?.misalignedDexes ?? NO_MISALIGNED).join("\n");
  // 同步外部缓存：错位说明 universe 缓存落后于推送帧，按退避重取 multiverse 直到下一帧对得上。
  // 对齐后错位集合变空、effect 清理即停；错位集合变化则从最短间隔重新开始。
  useEffect(() => {
    if (!data || misalignedKey === "") return;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      refetchMultiverse(queryClient);
      timer = setTimeout(tick, misalignedRefetchDelay(attempt));
      attempt += 1;
    };
    tick();
    return () => clearTimeout(timer);
  }, [data, misalignedKey, queryClient]);

  return joined?.ctxs ?? EMPTY;
}
