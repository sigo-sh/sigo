/**
 * useTradeCapacityLease —— 只持有、不渲染：把「当前交易对 + 全部持仓币」的 `(user, coin)`
 * `activeAssetData` 订阅挂着。
 *
 * 为什么要常驻：调整杠杆 / 保证金模式的面只认 `activeAssetData.leverage` 这一个权威源
 * （`tradingModePolicy`），权威帧不在手就得先等一轮 WS 往返再弹。入口只会出现在当前交易对
 * （下单区）和持仓行上，壳在更长的生命周期（mobile：App 前台）替这些币持有它，点下去时数据
 * 永远已经在手。
 *
 * 只 retain、不订 store：本 hook 不因推送重渲；持仓币由它自己按同一份需求持有账户快照（不依赖交易屏
 * 在场），币集合不变不重渲。
 * 币集合变化时新集合先 retain、旧集合在本任务末才释放——`tradeCapacity` 的 `graceMs` 为 0，
 * 同一个币若先放后取会当场 teardown 并擦掉已到手的帧。
 */
import { useEffect } from "react";

import type { Address, MarketDataDemand } from "@sigla/shared-kernel";

import { tradeCapacityKey } from "../../../infrastructure/realtime/tradeCapacityFeed";
import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";
import { useAccountPositionCoins } from "../account/useAccountRead";

const KEY_SEPARATOR = "\n";

export function useTradeCapacityLease(
  addr: Address | undefined,
  activeCoin: string | null | undefined,
  demand: MarketDataDemand,
): void {
  const feed = usePerpsRuntime().tradeCapacity;
  const positionCoins = useAccountPositionCoins(addr, demand);
  const coins = activeCoin ? [activeCoin, ...positionCoins] : positionCoins;
  // 按内容去重并拼成字符串当依赖：数组每次 render 新建，内容不变就不重新接线。
  const keys = [...new Set(coins.map((coin) => tradeCapacityKey(addr, coin)))]
    .filter((key) => key !== "")
    .join(KEY_SEPARATOR);
  const { data } = demand;

  useEffect(() => {
    if (!data || keys === "") return;
    // display: false —— 租约只要数据，不参与展示层的合帧节流（同下单票据的 retain）。
    const releases = keys.split(KEY_SEPARATOR).map((key) => feed.retain(key, { display: false }));
    return () => queueMicrotask(() => releases.forEach((release) => release()));
  }, [feed, keys, data]);
}
