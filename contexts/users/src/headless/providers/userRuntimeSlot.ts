import { createRuntimeSlot, useRuntime } from "@sigla/runtime-registry";

import type { UserRuntime } from "./userRuntime";

export const userRuntimeSlot = createRuntimeSlot<UserRuntime>("users");

export function useUserRuntime(): UserRuntime {
  return useRuntime(userRuntimeSlot);
}
