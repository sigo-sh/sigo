import { useEffect, useSyncExternalStore } from "react";

import type { EnvironmentConnection } from "./connection.ts";
import {
  getEnvironmentProjectionStore,
  type MobileEnvironmentProjectionState,
} from "./environment-projection-store.ts";

export {
  APPROVAL_POLL_MS,
  getEnvironmentProjectionStore,
  MobileEnvironmentProjectionStore,
  resetEnvironmentProjectionStores,
  type EnvironmentProjectionStoreOptions,
  type MobileEnvironmentPhase,
  type MobileEnvironmentProjectionState,
} from "./environment-projection-store.ts";

/**
 * 订阅一台电脑的统一环境投影流：
 * - `active` 为 false（进后台或页面不可见）时释放保留计数，无其他消费者时立即中止流省电；
 * - `networkEpoch` 递增（网络恢复）时立即唤醒退避重连，对齐最新快照。
 */
export function useEnvironmentProjection(
  connection: EnvironmentConnection,
  active: boolean,
  networkEpoch = 0,
): {
  state: MobileEnvironmentProjectionState;
  retry: () => void;
  reconnectNow: () => void;
} {
  const store = getEnvironmentProjectionStore(connection);
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);

  useEffect(() => {
    if (!active) return;
    return store.retain();
  }, [store, active]);

  useEffect(() => {
    if (!active || networkEpoch === 0) return;
    store.reconnectNow();
  }, [store, active, networkEpoch]);

  return {
    state,
    retry: () => store.retry(),
    reconnectNow: () => store.reconnectNow(),
  };
}
