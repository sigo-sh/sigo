/**
 * usePriceHistories — **一批** token 的概率历史读 hook（CLOB `POST /batch-prices-history`）。
 *
 * 存在理由：`usePriceHistory` 是**单 token** 的，而 hook 不能在变长循环里调；且 N 条线要叠进
 * **同一个 SVG**，靠「每条腿一个子组件各自取数」拿不上来。
 *
 * **一发拿全，非 N 次并发**：官方给了批量面（≤20 个 asset id / 请求）⇒ 单个 `useQuery` 而非
 * `useQueries`，4 条线 = **1 个请求**。⚠️ **调用方仍负责截断**：真实多结果事件可有 20+ 腿，超上限要分批。
 *
 * **实时策略 = 定时重拉，不是 WS append**：`prices-history` 的 `p` 是**裸中价**，与 WS 的
 * `observedProbability`（带 10¢ 守卫、宽价差退成交价）**不是同一个量**——实测宽价差市场上两者可差
 * 8 倍（0.1 vs 0.8），append 会让折线末端垂直跳变。服务端做 `p` 的唯一真相源，壳侧 morph 平滑过渡。
 * 见 CONTEXT.md §`p` + `.scratch/prediction-probability-chart/FINDINGS-price-history-semantics.md`。
 *
 * 换批量面的**两项已知代价**（都是拿「N→1 请求」换的，明账）：
 * 1. **不与单条版 `usePriceHistory` 共享缓存**——批量 queryKey 绑「腿集合」，与 per-token key 形状不同。
 * 2. **失败是整批的**——`useQueries` 时代「一条腿失败不连累其余」的性质没了（含某个 token id 非法
 *    可能 400 掉整批）。响应内**缺某腿**仍是安全的（→ 该腿空点集，调用方省略该线，不塌整块）。
 */
import { useQuery } from "@tanstack/react-query";

import type { PricePoint } from "../../../domain/entities/PricePoint";
import { fetchBatchPriceHistory } from "../../../infrastructure/clob/fetchBatchPriceHistory";
import type { PriceHistoryInterval } from "../../../infrastructure/clob/priceHistoryQuery";

/**
 * 重拉节奏。⚠️ **不再与 `useTrendingEvents` 同步**——那个 hook 随 ADR-0085 D4 提到 60s 去对齐它自己
 * 端点的边缘 TTL，而本 hook 打的是 CLOB `/batch-prices-history`（无我方缓存层）⇒ 两者从此各按各的
 * 上游节奏定，别再把这个数当「全仓 idiom」跟着改。
 */
const REFETCH_MS = 30_000;

export interface PriceHistorySeries {
  /** clobTokenId（与入参同序、同数量，调用方据此对回自己的腿）。 */
  readonly tokenId: string;
  /** 该 token 的概率历史；未到 / 失败 / 响应缺该腿 → 空数组（调用方据此省略该线，不塌整块）。 */
  readonly points: readonly PricePoint[];
}

/**
 * 🔴 **返回对象而不是裸数组**（ADR-0065 A-17）：空 `points` 同时是「还没取」「取回来就是没有」
 * 「响应缺这条腿」三件事，光看数组分辨不出 ⇒ 调用方只能把加载中渲成空态（详情页实测：数据没到
 * 却写着「No price history available.」）。状态是 hook 才有的知识，别让每个壳自己去猜。
 */
export interface PriceHistoriesResult {
  /** 与入参 **同序同长**的序列数组。 */
  readonly series: readonly PriceHistorySeries[];
  /**
   * 首份数据还没到（**空点集与它是两回事**）。
   *
   * ⚠️ 用 `isLoading` 不是 `isPending`：`enabled` 为假时 RQ 的 `isPending` 恒真，
   * 零腿的事件会被判成「永远在加载」而挂着转圈；`isLoading = isPending && isFetching`
   * 正好把「压根没发请求」排除在外。
   */
  readonly isLoading: boolean;
  /**
   * 这一批取失败了（**空点集的第四种含义**）。
   *
   * 🔴 没有它，壳分不出「这个盘就是没有历史」与「刚才那发挂了」——两者都是 `isLoading:false` +
   * 空 `series`，而**失败是整批的**（见文件头代价 2：一个非法 token id 就能 400 掉整批）。
   * 壳把两者渲成同一句「暂无历史」= 对一次网络故障断言了一个市场事实，且不给重试口
   * （mobile 详情页的概率图正是这个形状）。
   */
  readonly isError: boolean;
  /**
   * 手动重取这一批。失败态没有它就是**死屏**：本 hook 的自动重取是 30s 一轮，而调用方
   * （详情页概率图）在那一轮里除了一句错误文案什么都给不出来。
   */
  readonly refetch: () => void;
}

/**
 * @param tokenIds 要取的 clobTokenId 列表（**已由调用方截断**至 ≤ `MAX_BATCH_MARKETS`）
 * @param interval 时间框
 */
export function usePriceHistories(
  tokenIds: readonly string[],
  interval: PriceHistoryInterval,
): PriceHistoriesResult {
  // 排序后入 key：queryKey 是**结构化哈希**（非引用比较）→ 每渲染换新数组引用无妨；
  // 排序让「同一组腿、顺序不同」命中同一份缓存（响应是 map，与请求顺序无关）。
  const sortedMarkets = [...tokenIds].sort();
  const { data, isLoading, isError, refetch } = useQuery<Map<string, PricePoint[]>>({
    queryKey: ["prediction", "batchPriceHistory", sortedMarkets, interval],
    queryFn: ({ signal }) => fetchBatchPriceHistory({ markets: sortedMarkets, interval, signal }),
    staleTime: REFETCH_MS,
    refetchInterval: REFETCH_MS,
    enabled: sortedMarkets.length > 0,
  });

  // 按**入参顺序**还原（响应是 map；调用方按下标对回自己的腿）。
  return {
    series: tokenIds.map((tokenId) => ({ tokenId, points: data?.get(tokenId) ?? [] })),
    isLoading,
    isError,
    // 包一层丢掉返回值：调用方要的是「再打一次」，不该拿到 RQ 的 result 对象再自己 await。
    refetch: () => void refetch(),
  };
}
