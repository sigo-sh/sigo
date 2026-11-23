import { createRuntimeSlot, useRuntime } from "@sigla/runtime-registry";

import type { PredictionRuntime } from "./predictionRuntime";

export const predictionRuntimeSlot = createRuntimeSlot<PredictionRuntime>("prediction");

export function usePredictionRuntime(): PredictionRuntime {
  return useRuntime(predictionRuntimeSlot);
}
