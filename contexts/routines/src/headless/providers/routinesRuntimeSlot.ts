import { createRuntimeSlot, useRuntime } from "@sigla/runtime-registry";

import type { RoutinesRuntime } from "../../infrastructure/client/routinesRuntime";

/** 壳注入所有者会话读取口的 slot（label 与壳 `RuntimeDeps` 的键同名 `routines`）。 */
export const routinesRuntimeSlot = createRuntimeSlot<RoutinesRuntime>("routines");

export function useRoutinesRuntime(): RoutinesRuntime {
  return useRuntime(routinesRuntimeSlot);
}
