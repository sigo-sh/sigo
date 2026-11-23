/**
 * useMarketTradeSeed — 给盘口 `Last` 做**冷启动播种**的近期成交（Data API `/trades`）。
 *
 * 打开一个 5m updown 盘时，WS 的下一笔成交可能要等几十秒才来，而窗口本身只有 5 分钟 ⇒ 分隔条
 * 大概率整个窗口都显 `—`。这一发把它补上，随后由 WS 接管（守卫见 domain `newerTrade`）。
 *
 * **按 market 取而非按 token**：`/trades` 根本没有 token 级过滤（传 `asset` 会静默返回全站 firehose，
 * 见 `fetchMarketTrades` 文件头）。好处是**一发覆盖两侧**——正合 `Last` 要看两侧的语义，
 * 且不必为对侧多打一发。
 *
 * **不定时重拉**：这是**播种**不是实时源，实时归 WS。重拉只会拿秒级精度的旧数据去和毫秒级的
 * WS 帧较劲，纯属浪费。
 *
 * **失败无声**：拿不到就退回 `—`，**绝不把盘口面板打成错误态**——盘口本身来自 `/book`，与这一发无关。
 */
import { useQuery } from "@tanstack/react-query";

import {
  fetchMarketTrades,
  type MarketTradeObservation,
} from "../../../infrastructure/data-api/fetchMarketTrades";

/** 种子只在冷启动有用，WS 接管后就过时了——给一个宽松的新鲜期，避免同页多处重复打。 */
const STALE_MS = 60_000;

const EMPTY: readonly MarketTradeObservation[] = [];

/**
 * @param conditionId 该 market 的 `conditionId`；`null` = 调用方拿不到 ⇒ 不发请求（退回纯 WS 行为）。
 * @param enabled 调用方的闸——应在**盘口确认活着后**才置 true。实测已结算 market 的 `/trades` 仍返
 *   **200 + 完整历史**（与 `/book` 的 404 不同调，FINDINGS §I-5）⇒ 在还不知道盘口在不在时就发，
 *   等于对每个死盘白打一发、且把那份陈旧数据缓存下来冒充实时成交价。
 */
export function useMarketTradeSeed(
  conditionId: string | null,
  enabled: boolean,
): readonly MarketTradeObservation[] {
  const { data } = useQuery({
    queryKey: ["prediction", "market-trades", conditionId],
    queryFn: ({ signal }) => fetchMarketTrades({ conditionId: conditionId ?? "", signal }),
    enabled: conditionId !== null && conditionId !== "" && enabled,
    staleTime: STALE_MS,
  });
  return data ?? EMPTY;
}
