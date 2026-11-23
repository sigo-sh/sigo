import { createRuntimeSlot, useRuntime } from "@sigla/runtime-registry";

import type { FundsRuntime } from "./fundsRuntime";

export const fundsRuntimeSlot = createRuntimeSlot<FundsRuntime>("funds");

export function useFundsRuntime(): FundsRuntime {
  return useRuntime(fundsRuntimeSlot);
}
