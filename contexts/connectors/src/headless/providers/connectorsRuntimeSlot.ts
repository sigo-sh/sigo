import { createRuntimeSlot, useRuntime } from "@sigla/runtime-registry";

import type { ConnectorsRuntime } from "../../infrastructure/client/connectorsRuntime";

/** 壳注入所有者会话读取口的 slot（label 与壳 `RuntimeDeps` 的键同名 `connectors`）。 */
export const connectorsRuntimeSlot = createRuntimeSlot<ConnectorsRuntime>("connectors");

export function useConnectorsRuntime(): ConnectorsRuntime {
  return useRuntime(connectorsRuntimeSlot);
}
