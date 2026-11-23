import { createRuntimeSlot, useRuntime } from "@sigla/runtime-registry";

import type { TradeExecutionRuntime } from "../../infrastructure/client/tradeExecutionRuntime";

/** 壳注入所有者会话读取口的 slot（label 与壳 `RuntimeDeps` 的键同名 `tradeExecution`）。 */
export const tradeExecutionRuntimeSlot = createRuntimeSlot<TradeExecutionRuntime>("tradeExecution");

export function useTradeExecutionRuntime(): TradeExecutionRuntime {
  return useRuntime(tradeExecutionRuntimeSlot);
}
