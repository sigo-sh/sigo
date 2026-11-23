import { createRuntimeSlot, useRuntime } from "@sigla/runtime-registry";

import type { VaultsRuntime } from "./vaultsRuntime";

export const vaultsRuntimeSlot = createRuntimeSlot<VaultsRuntime>("vaults");

export function useVaultsRuntime(): VaultsRuntime {
  return useRuntime(vaultsRuntimeSlot);
}
