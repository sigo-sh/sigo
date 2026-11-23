import { useStakingValidatorTable, type Delegation, type Validator } from "@sigla/staking";

/** 窗口属于当前视图、各实例各自保留；排序走持久化偏好（SIGLA-1323），行投影与格式化走包根读模型。 */
export function useValidatorPerformance(
  validators: readonly Validator[],
  delegations: readonly Delegation[],
) {
  return useStakingValidatorTable(validators, delegations);
}
