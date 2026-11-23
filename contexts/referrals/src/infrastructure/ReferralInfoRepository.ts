/**
 * Referral 的 HL `/info` ACL（薄包 SDK InfoClient，ADR-0008）。
 * 零领域整形——raw DTO 透传，投影交给 application 的 mapper（同 staking StakingInfoRepository 模式）。
 * ReferralInfoClient 由 shared-kernel `createInfoClient` 结构满足。
 */
import type { Address } from "@sigla/shared-kernel";

import type { RawReferralResponse } from "../application/referralMappers";

export interface ReferralInfoClient {
  referral(params: { readonly user: Address }): Promise<RawReferralResponse>;
}

export class ReferralInfoRepository {
  private readonly client: ReferralInfoClient;

  constructor(client: ReferralInfoClient) {
    this.client = client;
  }

  getReferral(user: Address): Promise<RawReferralResponse> {
    return this.client.referral({ user });
  }
}
