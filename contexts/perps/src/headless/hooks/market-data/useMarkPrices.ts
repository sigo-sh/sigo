/**
 * useMarkPrices —— 一组 coin 的实时 markPx（coin → markPx，ADR-0152 决策 4）。
 *
 * 逐 coin retain 现有的 `activeAssetCtx` feed（与交易页行情条、持仓行共用订阅），只收调用方真正
 * 要展示的 coin——Portfolio 持仓只为几个 coin 取价，不订全市场 ctx；HIP-3 coin（`xyz:*`）同样覆盖。
 * markPx 没变（只有 funding / OI 等其他字段变）时返回同一 Map 引用。
 * 被 sheet 盖满（`display=false`）时帧只进接收层、不往展示 store 合帧，WS 不退订。
 *
 * 🔴 仅展示用：失焦退订后回屏，首帧前返回的是上一份 mark（ADR-0153），不得拿来签名定价。
 */
import { useEffect, useMemo, useRef } from "react";

import type { CoinFeed, MarketDataDemand, Unsubscribe } from "@sigla/shared-kernel";

import type { AssetCtxState } from "../../../infrastructure/realtime/marketDataFeeds";
import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";
import { useDisplayStore } from "./useDisplaySelection";

function coinsOf(key: string): ReadonlyArray<string> {
  return key === "" ? [] : key.split("\n");
}

function sameMarks(a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>): boolean {
  if (a.size !== b.size) return false;
  for (const [coin, px] of b) if (a.get(coin) !== px) return false;
  return true;
}

/**
 * 按差集增减 retain：先接新 coin、再放掉移除的——整组重订会让没变的 coin 也退订一轮。
 */
function syncHolds(
  held: Map<string, Unsubscribe>,
  wanted: ReadonlyArray<string>,
  retain: (coin: string) => Unsubscribe,
): void {
  const wantedSet = new Set(wanted);
  for (const coin of wantedSet) if (!held.has(coin)) held.set(coin, retain(coin));
  for (const [coin, release] of held) {
    if (wantedSet.has(coin)) continue;
    release();
    held.delete(coin);
  }
}

/** 把多个 per-coin store 拼成一个 store 形状的源；读到的 Map 内容不变时保持同一引用。 */
function markPricesSource(feed: CoinFeed<AssetCtxState>, coins: ReadonlyArray<string>) {
  let snapshot: ReadonlyMap<string, string> = new Map();
  return {
    getState: () => {
      const next = new Map<string, string>();
      for (const coin of coins) {
        // 显式读 feed 退订后保留的上一份（ADR-0153）：回屏先显示上一份 mark，不闪 `—`。
        // 仅展示用——签名路径走 `useMarkPrice` / `useReadMarkSnapshot`，它们只认本次订阅。
        const markPx = feed.storeFor(coin).getState().ctx?.markPx;
        if (markPx !== undefined) next.set(coin, markPx);
      }
      if (!sameMarks(snapshot, next)) snapshot = next;
      return snapshot;
    },
    subscribe: (listener: () => void) => {
      const offs = coins.map((coin) => feed.storeFor(coin).subscribe(listener));
      return () => {
        for (const off of offs) off();
      };
    },
  };
}

export function useMarkPrices(
  coins: ReadonlyArray<string>,
  demand: MarketDataDemand,
): ReadonlyMap<string, string> {
  const feed = usePerpsRuntime().assetCtx;
  const { display, data } = demand;
  // 入参数组每渲染都是新引用：去重排序成稳定 key，订阅与拼接源都按 key 走。
  const coinsKey = [...new Set(coins)]
    .filter((coin) => coin.length > 0)
    .sort()
    .join("\n");

  // 数据持有（`display: false`）与展示持有各按 coin 差集增减，分两个 effect：display 翻转只动展示持有，
  // 数据持有不跟着退订重订；被盖满时只撤展示持有，帧只进接收层、不往展示 store 合帧。
  const dataHeld = useRef(new Map<string, Unsubscribe>());
  const displayHeld = useRef(new Map<string, Unsubscribe>());
  useEffect(() => {
    syncHolds(dataHeld.current, data ? coinsOf(coinsKey) : [], (coin) =>
      feed.retain(coin, { display: false }),
    );
  }, [feed, coinsKey, data]);
  useEffect(() => {
    syncHolds(displayHeld.current, data && display ? coinsOf(coinsKey) : [], (coin) =>
      feed.retain(coin),
    );
  }, [feed, coinsKey, data, display]);
  useEffect(() => {
    const holds = [dataHeld.current, displayHeld.current];
    return () => {
      for (const held of holds) {
        for (const release of held.values()) release();
        held.clear();
      }
    };
  }, [feed]);

  // 源的身份决定 useDisplayStore 的订阅身份，必须只随 coin 集合变（不是性能 memo）。
  const source = useMemo(() => markPricesSource(feed, coinsOf(coinsKey)), [feed, coinsKey]);
  return useDisplayStore(source, (marks) => marks, display);
}
