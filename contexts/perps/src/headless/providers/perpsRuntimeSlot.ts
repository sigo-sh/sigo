import { createRuntimeSlot, useRuntime } from "@sigla/runtime-registry";

import type { PerpsRuntime } from "./perpsRuntime";

export const perpsRuntimeSlot = createRuntimeSlot<PerpsRuntime>("perps");

export function usePerpsRuntime(): PerpsRuntime {
  return useRuntime(perpsRuntimeSlot);
}
