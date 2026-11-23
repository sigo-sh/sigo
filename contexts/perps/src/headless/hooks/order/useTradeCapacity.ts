/**
 * useTradeCapacity —— 单 (user, coin) 的**逐方向**可用额度 / 最大可下量（HL `activeAssetData`）。
 *
 * 下单区 Available / Max / 滑杆分母的唯一来源（SIGLA-70）：官方 perps 下单区就是直接读这条
 * 服务端数据，客户端凑不出方向差。未连钱包 / coin 未就位 → undefined（壳印 `--`、Max 归 0，
 * 与官方 `?? 0` 同款，不拿账户级标量顶替）。
 */
import { useEffect } from "react";
import { useStore } from "zustand";

import type { Address } from "@sigla/shared-kernel";

import type { TradeCapacity } from "../../../domain/entities/TradeCapacity";
import { tradeCapacityKey } from "../../../infrastructure/realtime/tradeCapacityFeed";
import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";

export function useTradeCapacity(
  addr: Address | undefined,
  coin: string | undefined,
): TradeCapacity | undefined {
  const feed = usePerpsRuntime().tradeCapacity;
  // 空串 = 惰性 entry：永不 retain ⇒ 永不订阅（同 useAssetCtx 的空 coin 守卫，SIGLA-69）。
  const key = tradeCapacityKey(addr, coin);
  useEffect(() => (key === "" ? undefined : feed.retain(key)), [feed, key]);
  return useStore(feed.storeFor(key), (s) => s.capacity);
}
