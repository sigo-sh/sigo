import { createRuntimeSlot, useRuntime } from "@sigla/runtime-registry";

import type { ReferralRuntime } from "./referralRuntime";

export const referralRuntimeSlot = createRuntimeSlot<ReferralRuntime>("referral");

export function useReferralRuntime(): ReferralRuntime {
  return useRuntime(referralRuntimeSlot);
}
