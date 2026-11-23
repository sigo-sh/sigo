import { createRuntimeSlot, useRuntime } from "@sigla/runtime-registry";

import type { StrategyRuntime } from "../../infrastructure/client/strategyRuntime";

/** 壳注入 strategy 平台差异的 slot（label 与两壳装配根 deps 的键同名 `strategy`）。 */
export const strategyRuntimeSlot = createRuntimeSlot<StrategyRuntime>("strategy");

export function useStrategyRuntime(): StrategyRuntime {
  return useRuntime(strategyRuntimeSlot);
}
