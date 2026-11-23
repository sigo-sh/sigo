/**
 * useTopHolders — 详情页 Top Holders 面的取数（ADR-0065 A-20 · PRD R-A8）。
 *
 * 🔴 **零 WS、零轮询、零预取**，三条各有各的理由：
 * - **不接 WS**：官网详情页 WS 只订 `activity` / `comments` / `crypto_prices_chainlink`，
 *   **上游就没有 holders 主题**——不是我们选择不订。
 * - **`staleTime: 120_000` 对齐上游 `cache-control: public, max-age=120`**（实测 `cf-cache-status: HIT`）
 *   ⇒ 比它更密的重取必然拿到同一份副本，是纯浪费。故**不设 `refetchInterval`**。
 * - live 5m 盘每分钟结束一次的「洗牌」靠 **切窗 = 新 `conditionId` = 新 query key** 自动跟上，不需要轮询。
 *
 * `conditionId === ""`（锚不成立）⇒ `enabled: false` ⇒ **一个请求都不发**，两列各自空（PRD R-A8/R-B8：
 * 零网络请求 + 渲空态，tab 不隐藏）。
 *
 * ⚠️ 「没有查询对象」与「查了个空」在**壳上不区分**——两者都落列级空态那一行文案。区分得出的只有
 * **加载中**（`isLoading`）：`enabled: false` 时 React Query 不进 pending ⇒ 不会拿骨架冒充「在查」。
 *
 * 列组装是 **domain 纯函数**（`projectHolderColumns`），**本 hook 只调用不算**——派生别在 hook 里裸算。
 */
import { useQuery } from "@tanstack/react-query";

import type { HoldersColumnsRef } from "../../../domain/calculators/market/holdersColumns";
import {
  HOLDER_FETCH_LIMIT,
  projectHolderColumns,
  type HolderColumn,
  type PredictionHolderGroup,
} from "../../../domain/entities/PredictionHolder";
import { fetchHolders } from "../../../infrastructure/data-api/fetchHolders";

/** 与上游边缘缓存 TTL 同值（见 docblock）。 */
const HOLDERS_STALE_MS = 120_000;

export interface UseTopHoldersResult {
  /** **恒 2 列**；缺的那侧 `holders: []`（不是少一个元素）。 */
  readonly columns: readonly [HolderColumn, HolderColumn];
  readonly isLoading: boolean;
  /** 🔴 **裸 `isError`**——本面单发拉够、无拼接、无翻页，没有「已读列表被瞬时 5xx 抹掉」的适用面。 */
  readonly isError: boolean;
  /** 失败态 `Retry` 的落点：真重取，不是把错误态藏起来。 */
  readonly refetch: () => void;
}

export function useTopHolders(ref: HoldersColumnsRef): UseTopHoldersResult {
  const conditionId = ref.conditionId;
  const query = useQuery<PredictionHolderGroup[]>({
    // `limit` 进 key：改了拉取量就该是另一份缓存（**渲染行数不进 key**——折叠/展开是同一份数据的视图态）。
    queryKey: ["prediction", "holders", conditionId, HOLDER_FETCH_LIMIT],
    queryFn: ({ signal }) => fetchHolders({ conditionId, signal }),
    enabled: conditionId !== "",
    staleTime: HOLDERS_STALE_MS,
  });

  return {
    columns: projectHolderColumns(query.data ?? [], ref),
    isLoading: query.isLoading,
    isError: query.isError,
    refetch: () => void query.refetch(),
  };
}
