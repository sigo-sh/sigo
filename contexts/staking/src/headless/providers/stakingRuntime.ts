/** Staking 读 runtime 的纯装配；生产 adapter 与生命周期由壳的 Provider 持有。 */

import {
  createStakingExchange,
  type StakingExchange,
} from "../../infrastructure/StakingExchangeClient";
import {
  StakingInfoRepository,
  type StakingInfoClient,
} from "../../infrastructure/StakingInfoRepository";

/** master 钱包直签的写口工厂（ADR 0107-staking-standalone-surface-and-master-signed-writes D2）：签名参数由写 hook 自取后传入。 */
export type StakingExchangeFactory = (
  ...args: Parameters<typeof createStakingExchange>
) => StakingExchange;

export interface StakingRuntime {
  readonly info: StakingInfoRepository;
  readonly createExchange: StakingExchangeFactory;
}

export interface StakingRuntimeDeps {
  readonly infoClient: StakingInfoClient;
  /** 缺省 = 生产 HL exchange client；测试 runtime 换成替身。 */
  readonly createExchange?: StakingExchangeFactory;
}

export function createStakingRuntime(deps: StakingRuntimeDeps): StakingRuntime {
  return {
    info: new StakingInfoRepository(deps.infoClient),
    createExchange: deps.createExchange ?? createStakingExchange,
  };
}
