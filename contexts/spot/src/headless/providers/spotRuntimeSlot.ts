import { createRuntimeSlot, useRuntime } from "@sigla/runtime-registry";

import type { SpotRuntime } from "./spotRuntime";

export const spotRuntimeSlot = createRuntimeSlot<SpotRuntime>("spot");

export function useSpotRuntime(): SpotRuntime {
  return useRuntime(spotRuntimeSlot);
}
