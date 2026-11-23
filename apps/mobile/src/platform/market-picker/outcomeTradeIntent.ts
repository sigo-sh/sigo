// Outcome 方向意图信箱：详情页 → 交易面。
//
// 详情页的「买入」要把方向意图（buy）带进交易表单，但下单草稿住在 `OutcomeOrderTicketProvider`
// （只在交易面挂载、身份由内核接管）。这里是壳级的一次性「待应用方向」信箱：详情页按 slug 投递，
// Provider 挂载 / 路由身份对上时认领并清空。信箱绑 slug——投递后若用户在别处换了市场，陈旧意图
// 不会被塞给新市场的表单。
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";

export type OutcomeTradeDirection = "buy" | "sell";

interface PendingOutcomeDirection {
  readonly slug: string;
  readonly direction: OutcomeTradeDirection;
  readonly postedAt: number;
}

/** 意图时效：交易面没认领（slug 对不上 / 没挂载）就作废，免得很久以后被别处进来的同市场表单误领。 */
const PENDING_TTL_MS = 15_000;

interface OutcomeTradeEntryState {
  readonly pending: PendingOutcomeDirection | null;
}

const outcomeTradeEntryStore = createStore<OutcomeTradeEntryState>(() => ({ pending: null }));

/** 详情页「买入」投递：绑 slug，覆盖上一份未认领的意图。 */
export function setPendingOutcomeDirection(slug: string, direction: OutcomeTradeDirection): void {
  outcomeTradeEntryStore.setState({ pending: { slug, direction, postedAt: Date.now() } });
}

export function usePendingOutcomeDirection(): PendingOutcomeDirection | null {
  return useStore(outcomeTradeEntryStore, (state) => state.pending);
}

/** 认领并清空：仅当待应用意图属于 `slug` 才返回方向；其它情形保持不动。 */
export function claimPendingOutcomeDirection(slug: string): OutcomeTradeDirection | null {
  const { pending } = outcomeTradeEntryStore.getState();
  if (pending === null || pending.slug !== slug) return null;
  outcomeTradeEntryStore.setState({ pending: null });
  return Date.now() - pending.postedAt > PENDING_TTL_MS ? null : pending.direction;
}
