import { useEffect, useState } from "react";

import type { OutcomeTrade } from "../../infrastructure/OutcomeSubscriptionRepository";
import { useOutcomeRuntime } from "../providers/outcomeRuntimeSlot";

const MAX_TRADES = 50;

interface TradesEntry {
  readonly coin: string;
  readonly trades: ReadonlyArray<OutcomeTrade>;
}

/**
 * 订阅指定 outcome coin 的最近成交（最新在前，上限 {@link MAX_TRADES}）；
 * coin 为 undefined 或切换中时返回空列表。
 *
 * HL trades channel 订阅即推全量快照（批内旧→新），后续推增量批；
 * 合批 `reverse().concat().slice` 与 perps TradesFeed 一致。per-coin guard
 * 使切 coin 从空起步，杜绝旧 coin 残留串台。
 */
export function useOutcomeRecentTrades(coin: string | undefined): ReadonlyArray<OutcomeTrade> {
  const runtime = useOutcomeRuntime();
  const [entry, setEntry] = useState<TradesEntry | undefined>();

  useEffect(() => {
    if (!coin) return;
    return runtime.sub.subscribeTrades(coin, (batch) => {
      setEntry((prev) => {
        const base = prev !== undefined && prev.coin === coin ? prev.trades : [];
        return { coin, trades: [...batch].reverse().concat(base).slice(0, MAX_TRADES) };
      });
    });
  }, [coin, runtime]);

  // 过滤掉旧 coin 的残留（切币瞬间的陈旧缓冲）
  return entry !== undefined && entry.coin === coin ? entry.trades : [];
}
