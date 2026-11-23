import { useEffect, useMemo } from "react";

import type { Address, MarketDataDemand } from "@sigla/shared-kernel";

import type { SpotOpenOrder } from "../../../domain/entities/SpotOpenOrder";
import { useSpotRuntime } from "../../providers/spotRuntimeSlot";
import { useDisplaySelection } from "../market-data/useDisplaySelection";
import { createSpotOpenOrdersSource, retainSpotOpenOrders } from "./spotOpenOrdersSubscription";

export function useSpotOpenOrders(
  addr: Address | undefined,
  demand: MarketDataDemand,
): ReadonlyArray<SpotOpenOrder> {
  const runtime = useSpotRuntime();
  // 账户归约是业务需求，不随展示冻结（`display` 只停发布）；失焦 ⇒ `data:false` 才真的退订
  // （ADR-0130 决策 2）。effect 保证 render 不触碰外部订阅。
  const { data: wantsData, display } = demand;
  useEffect(
    () => (addr && wantsData ? retainSpotOpenOrders(runtime, addr) : undefined),
    [addr, runtime, wantsData],
  );
  const source = useMemo(
    () => (addr ? createSpotOpenOrdersSource(runtime, addr) : EMPTY_SOURCE),
    [addr, runtime],
  );
  return useDisplaySelection(source, (orders) => orders, display);
}

const EMPTY_ORDERS: ReadonlyArray<SpotOpenOrder> = [];
const EMPTY_SOURCE = {
  getSnapshot: () => EMPTY_ORDERS,
  subscribe: () => () => undefined,
};
