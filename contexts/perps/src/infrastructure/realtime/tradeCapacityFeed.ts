/**
 * tradeCapacityFeed —— `activeAssetData`（逐方向 Available / Max）的 keyed feed 装配。
 *
 * 与 l2Book / assetCtx 的差别只有一个：entry key 是 **(user, coin) 复合键**而非裸 coin
 * ——HL 这条 channel 两者都要。复用 `CoinFeed` 的 refcount + 切键换 store 语义
 * （换币 / 换账户都自动落到新 store，旧值不可能漏给新上下文）。
 */
import { defineCoinFeed, type Address, type CoinFeed } from "@sigla/shared-kernel";

import type { TradeCapacity } from "../../domain/entities/TradeCapacity";
import type { PerpsSubscriptionRepository } from "../PerpsSubscriptionRepository";

export interface TradeCapacityState {
  readonly capacity: TradeCapacity | undefined;
}

const SEP = "|";

/** 复合 entry key；`user`/`coin` 任一缺席即返回 ""（惰性 entry，永不订阅）。 */
export function tradeCapacityKey(user: Address | undefined, coin: string | undefined): string {
  if (!user || !coin) return "";
  return `${user}${SEP}${coin}`;
}

export function createTradeCapacityFeed(
  sub: PerpsSubscriptionRepository,
): CoinFeed<TradeCapacityState> {
  return defineCoinFeed<TradeCapacity, TradeCapacityState>({
    mode: "latest",
    initial: () => ({ capacity: undefined }),
    subscribe: (key, push) => {
      const [user, coin] = key.split(SEP);
      // "" 惰性 entry 不该被 retain（hook 侧守卫）；真被调到也不发空参订阅——HL 会拒。
      if (!user || !coin) return () => undefined;
      return sub.subscribeTradeCapacity(user as Address, coin, push);
    },
    // "" 惰性 entry 没有订阅，transport 对空参 key 恒判 stale，无需特判。
    freshness: (key) => {
      const [user = "", coin = ""] = key.split(SEP);
      return sub.tradeCapacityFreshness(user as Address, coin);
    },
    reduce: (capacity) => ({ capacity }),
  });
}
