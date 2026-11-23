import type { Unsubscribe } from "../hl-acl";
import type { CoinFeed } from "./CoinFeed";
import { defineCoinFeed } from "./defineCoinFeed";
import type { FreshnessSource } from "./freshness";

export type SeededTradesStatus = "loading" | "failed" | "empty" | "ready";

export interface IdentifiedTrade {
  readonly time: number;
  readonly tid: number;
}

export interface SeededTradesState<Trade extends IdentifiedTrade> {
  readonly status: SeededTradesStatus;
  readonly trades: ReadonlyArray<Trade>;
}

interface SeededTradesFeedSpec<
  Trade extends IdentifiedTrade,
  State extends SeededTradesState<Trade>,
> {
  readonly initial: () => State;
  readonly subscribe: (
    coin: string,
    push: (trades: ReadonlyArray<Trade>) => void,
    onError: (error: unknown) => void,
  ) => Unsubscribe;
  readonly load: (coin: string, signal: AbortSignal) => Promise<ReadonlyArray<Trade>>;
  readonly maxItems: number;
  /** 见 `CoinFeedOptions.graceMs`；默认 0。 */
  readonly graceMs?: number | undefined;
  /** 见 `CoinFeedOptions.freshness`。 */
  readonly freshness?: ((coin: string) => FreshnessSource) | undefined;
  /** 首个权威结果的等待上限；默认 10 秒，超时不取消底层数据源。 */
  readonly firstResultTimeoutMs?: number;
  readonly project: (
    previous: State,
    status: SeededTradesStatus,
    trades: ReadonlyArray<Trade>,
  ) => State;
}

export type SeededTradesFeed<State> = CoinFeed<State> & {
  /** 仅 failed 的活跃 coin 可重试；重复调用保持单一 attempt。 */
  retry: (coin: string) => void;
};

type TradesEvent<Trade> =
  | { readonly type: "ws"; readonly trades: ReadonlyArray<Trade> }
  | { readonly type: "wsFailed" }
  | { readonly type: "seed"; readonly trades: ReadonlyArray<Trade> }
  | { readonly type: "deadline" }
  | { readonly type: "seedFailed" };

/**
 * REST seed 与 WS 追加流的领域中立接线：并发启动、取消保护、成交身份去重及有界排序。
 * coin 已由 CoinFeed store key 固定，因此单笔身份使用 HL 官方的 time + tid。
 */
export function createSeededTradesFeed<
  Trade extends IdentifiedTrade,
  State extends SeededTradesState<Trade>,
>(spec: SeededTradesFeedSpec<Trade, State>): SeededTradesFeed<State> {
  const tradeKey = (trade: Trade) => `${String(trade.time)}:${String(trade.tid)}`;
  const merge = (
    current: ReadonlyArray<Trade>,
    incoming: ReadonlyArray<Trade>,
    prepend: boolean,
  ): ReadonlyArray<Trade> => {
    let unique = new Map(current.map((trade) => [tradeKey(trade), trade]));
    incoming.forEach((trade, index) => {
      const key = tradeKey(trade);
      if (unique.has(key)) {
        unique.set(key, trade);
        return;
      }
      // 两源已归一为最新在前；同毫秒用相邻已知成交定位，回放不搬动旧成交。
      const previous = incoming[index - 1];
      const preceding = previous?.time === trade.time ? previous : undefined;
      const anchor =
        preceding ??
        incoming
          .slice(index + 1)
          .find((item) => item.time === trade.time && unique.has(tradeKey(item)));
      const entries = [...unique];
      const position = anchor
        ? entries.findIndex(([identity]) => identity === tradeKey(anchor)) + (preceding ? 1 : 0)
        : prepend
          ? 0
          : entries.length;
      unique = new Map([...entries.slice(0, position), [key, trade], ...entries.slice(position)]);
    });
    return [...unique.values()]
      .sort((left, right) => right.time - left.time)
      .slice(0, spec.maxItems);
  };

  const feed = defineCoinFeed<TradesEvent<Trade>, State>({
    mode: "append",
    initial: spec.initial,
    graceMs: spec.graceMs,
    freshness: spec.freshness,
    subscribe: (coin, push) => {
      let active = true;
      const abortController = new AbortController();
      let off: Unsubscribe = () => undefined;
      const deadline = setTimeout(() => {
        if (active) push([{ type: "deadline" }]);
      }, spec.firstResultTimeoutMs ?? 10_000);
      const onWsError = () => {
        if (active) push([{ type: "wsFailed" }]);
      };
      try {
        off = spec.subscribe(
          coin,
          (trades) => {
            if (!active) return;
            clearTimeout(deadline);
            push([{ type: "ws", trades }]);
          },
          onWsError,
        );
      } catch {
        onWsError();
      }
      void spec.load(coin, abortController.signal).then(
        (trades) => {
          if (!active) return;
          clearTimeout(deadline);
          push([{ type: "seed", trades }]);
        },
        () => {
          if (active) push([{ type: "seedFailed" }]);
        },
      );
      return () => {
        active = false;
        clearTimeout(deadline);
        abortController.abort();
        off();
      };
    },
    reduce: (previous, events) => {
      let trades = previous.trades;
      let status = previous.status;
      events.forEach((event) => {
        if (event.type === "seedFailed" || event.type === "wsFailed" || event.type === "deadline") {
          if (trades.length === 0 && status === "loading") status = "failed";
          return;
        }
        const incoming = event.type === "ws" ? [...event.trades].reverse() : event.trades;
        trades = merge(trades, incoming, event.type === "ws");
        status = trades.length === 0 ? "empty" : "ready";
      });
      return spec.project(previous, status, trades);
    },
  });
  return Object.assign(feed, {
    retry: (coin: string) => {
      if (feed.storeFor(coin).getState().status !== "failed") return;
      feed.restart(coin);
    },
  });
}
