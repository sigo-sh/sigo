import type BigNumber from "bignumber.js";

import {
  REFERRAL_CODE_VOLUME_THRESHOLD_USD,
  type EnterCodeAvailability,
  type ReferredBy,
} from "./Referral";

/**
 * 官方口径：`cumVlm` **严格大于** 10,000 美元后不可再绑码（"You cannot enter a code after
 * >$10,000 in volume."）—— 恰为 10,000 仍可绑，边界用 `isGreaterThan` 不用 `isGreaterThanOrEqualTo`。
 */
export function resolveEnterCodeAvailability(
  referredBy: ReferredBy | null,
  cumVlm: BigNumber,
): EnterCodeAvailability {
  if (referredBy) return { kind: "bound", code: referredBy.code };
  if (cumVlm.isGreaterThan(REFERRAL_CODE_VOLUME_THRESHOLD_USD)) return { kind: "volumeLocked" };
  return { kind: "enterable" };
}
