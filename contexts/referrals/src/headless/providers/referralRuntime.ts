/** Referral 读 runtime 的纯装配；生产 adapter 与生命周期由壳的 Provider 持有。 */

import {
  ReferralInfoRepository,
  type ReferralInfoClient,
} from "../../infrastructure/ReferralInfoRepository";

export interface ReferralRuntime {
  readonly info: ReferralInfoRepository;
}

export interface ReferralRuntimeDeps {
  readonly infoClient: ReferralInfoClient;
}

export function createReferralRuntime(deps: ReferralRuntimeDeps): ReferralRuntime {
  return { info: new ReferralInfoRepository(deps.infoClient) };
}
