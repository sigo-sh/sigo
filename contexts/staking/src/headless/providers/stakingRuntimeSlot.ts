import { createRuntimeSlot, useRuntime } from "@sigla/runtime-registry";

import type { StakingRuntime } from "./stakingRuntime";

export const stakingRuntimeSlot = createRuntimeSlot<StakingRuntime>("staking");

export function useStakingRuntime(): StakingRuntime {
  return useRuntime(stakingRuntimeSlot);
}
