import type { Address } from "@sigla/shared-kernel";

import type { ReferralOverview } from "../domain/Referral";
import { mapReferralOverview, type RawReferralResponse } from "./referralMappers";

export interface ReferralOverviewReader {
  getReferral(user: Address): Promise<RawReferralResponse>;
}

export async function loadReferralOverview(
  reader: ReferralOverviewReader,
  user: Address,
): Promise<ReferralOverview> {
  return mapReferralOverview(await reader.getReferral(user));
}
