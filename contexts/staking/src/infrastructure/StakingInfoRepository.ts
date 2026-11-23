/**
 * Staking 的 HL `/info` ACL（薄包 SDK InfoClient,ADR-0008）。
 * 零领域整形——raw DTO 透传,投影交给 application 的 mapper。
 * StakingInfoClient 由 shared-kernel `createInfoClient` 结构满足(同 vaults 的 VaultsInfoClient)。
 */
import type { Address } from "@sigla/shared-kernel";

import type {
  RawDelegation,
  RawDelegatorHistoryEntry,
  RawDelegatorReward,
  RawDelegatorSummary,
  RawValidatorSummary,
} from "../application/stakingMappers";
import type { StakingLinkState } from "../domain/stakingLink";
import { decodeStakingLink } from "./stakingLinkDecoder";

export interface StakingInfoClient {
  validatorSummaries(): Promise<readonly RawValidatorSummary[]>;
  delegatorSummary(params: { readonly user: Address }): Promise<RawDelegatorSummary>;
  delegations(params: { readonly user: Address }): Promise<readonly RawDelegation[]>;
  delegatorRewards(params: { readonly user: Address }): Promise<readonly RawDelegatorReward[]>;
  delegatorHistory(params: {
    readonly user: Address;
  }): Promise<readonly RawDelegatorHistoryEntry[]>;
  /** 只读 `stakingLink`;SDK 对它的类型声明有误,按 unknown 收、由 `decodeStakingLink` 判别。 */
  userFees(params: { readonly user: Address }): Promise<{ readonly stakingLink?: unknown }>;
}

export class StakingInfoRepository {
  private readonly client: StakingInfoClient;

  constructor(client: StakingInfoClient) {
    this.client = client;
  }

  getValidatorSummaries(): Promise<readonly RawValidatorSummary[]> {
    return this.client.validatorSummaries();
  }

  getDelegatorSummary(user: Address): Promise<RawDelegatorSummary> {
    return this.client.delegatorSummary({ user });
  }

  getDelegations(user: Address): Promise<readonly RawDelegation[]> {
    return this.client.delegations({ user });
  }

  getDelegatorRewards(user: Address): Promise<readonly RawDelegatorReward[]> {
    return this.client.delegatorRewards({ user });
  }

  getDelegatorHistory(user: Address): Promise<readonly RawDelegatorHistoryEntry[]> {
    return this.client.delegatorHistory({ user });
  }

  /** 当前地址视角的 Staking Link 状态(`userFees.stakingLink`,官方 UI 同一读源)。 */
  async getStakingLink(user: Address): Promise<StakingLinkState> {
    const fees = await this.client.userFees({ user });
    return decodeStakingLink(fees.stakingLink, user);
  }
}
