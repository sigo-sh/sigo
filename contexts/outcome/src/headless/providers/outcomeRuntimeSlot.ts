import { createRuntimeSlot, useRuntime } from "@sigla/runtime-registry";

import type { OutcomeRuntime } from "./outcomeRuntime";

export const outcomeRuntimeSlot = createRuntimeSlot<OutcomeRuntime>("outcome");

export function useOutcomeRuntime(): OutcomeRuntime {
  return useRuntime(outcomeRuntimeSlot);
}
