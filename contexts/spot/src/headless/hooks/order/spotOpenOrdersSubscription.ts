import { createStore, type StoreApi } from "zustand/vanilla";

import type { Address, DisplaySnapshotSource } from "@sigla/shared-kernel";

import type { SpotOpenOrder } from "../../../domain/entities/SpotOpenOrder";
import type { SpotRuntime } from "../../providers/spotRuntime";

interface OpenOrdersSubscription {
  refs: number;
  readonly store: StoreApi<ReadonlyArray<SpotOpenOrder>>;
  generation: object | undefined;
  stop: (() => void) | undefined;
}

const subscriptions = new WeakMap<SpotRuntime, Map<Address, OpenOrdersSubscription>>();
const EMPTY_ORDERS: ReadonlyArray<SpotOpenOrder> = [];

function registryFor(runtime: SpotRuntime): Map<Address, OpenOrdersSubscription> {
  let registry = subscriptions.get(runtime);
  if (!registry) {
    registry = new Map();
    subscriptions.set(runtime, registry);
  }
  return registry;
}

function entryForRetain(runtime: SpotRuntime, address: Address): OpenOrdersSubscription {
  const registry = registryFor(runtime);
  let entry = registry.get(address);
  if (!entry) {
    entry = {
      refs: 0,
      store: createStore<ReadonlyArray<SpotOpenOrder>>(() => EMPTY_ORDERS),
      generation: undefined,
      stop: undefined,
    };
    registry.set(address, entry);
  }
  return entry;
}

/** 页面隐藏时账户流继续归约；最后一个账户使用者离开才释放公共订阅。 */
export function retainSpotOpenOrders(runtime: SpotRuntime, address: Address): () => void {
  const registry = registryFor(runtime);
  const entry = entryForRetain(runtime, address);
  if (entry.refs === 0) {
    const generation = {};
    entry.generation = generation;
    entry.stop = runtime.sub.subscribeOpenOrders(address, (orders) => {
      if (entry.generation === generation) entry.store.setState(orders, true);
    });
  }
  entry.refs += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    entry.refs -= 1;
    if (entry.refs === 0) {
      entry.generation = undefined;
      entry.stop?.();
      entry.stop = undefined;
      registry.delete(address);
      entry.store.setState(EMPTY_ORDERS, true);
    }
  };
}

/** getSnapshot 保持 render-pure；注册表与外部订阅只在 React commit 的 subscribe 阶段创建。 */
export function createSpotOpenOrdersSource(
  runtime: SpotRuntime,
  address: Address,
): DisplaySnapshotSource<ReadonlyArray<SpotOpenOrder>> {
  return {
    getSnapshot: () => subscriptions.get(runtime)?.get(address)?.store.getState() ?? EMPTY_ORDERS,
    subscribe: (listener) => {
      const release = retainSpotOpenOrders(runtime, address);
      const entry = subscriptions.get(runtime)?.get(address);
      if (!entry) throw new Error("Spot open-orders subscription was not retained");
      const off = entry.store.subscribe(listener);
      return () => {
        off();
        release();
      };
    },
  };
}
