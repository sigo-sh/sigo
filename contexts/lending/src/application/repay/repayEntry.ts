import type BigNumber from "bignumber.js";

import type { AccountAbstractionMode } from "@sigla/account";

import {
  resolveRepayAvailability,
  type EarnActionBlockReason,
  type EarnRepayRoute,
} from "../../domain/earnActionEligibility";
import type { LendingAccountPosition, LendingAccountState } from "../../domain/LendingModels";

export type LendingRepayEntry = (
  | {
      readonly kind: "eligible";
      readonly route: EarnRepayRoute;
      readonly debt: LendingAccountPosition;
    }
  | { readonly kind: "ineligible"; readonly reason: EarnActionBlockReason }
) & {
  /**
   * 最近一次可信的权威债务快照；**borrow 读本身**不可信时才是 undefined。
   *
   * 与 `kind` 分开是因为「已确认清零」和「读不到」在 UI 上必须可区分——全额偿还成功后债务
   * 确实是 0，不该退化成「请重试权威读取」。判据只看 borrow 读的可信度，不看资格。
   */
  readonly verifiedDebt: BigNumber | undefined;
};

/**
 * 单 token Repay 入口（Trade 页 spot 行）：先把 query 读态折叠成「账户状态是否可作判据」，
 * 再交给 Earn Action Eligibility 的 `resolveRepayAvailability`——与 Earn 页同一口径（ADR-0165 后果）。
 * 加载 / 背景刷新 / 失败 / 回读被挡 / token 精度未知一律 fail closed。
 */
export function resolveLendingRepayEntry(input: {
  readonly accountMode: AccountAbstractionMode | undefined;
  readonly account: LendingAccountState | undefined;
  readonly token: number;
  readonly isLoading: boolean;
  readonly isFetching: boolean;
  readonly isError: boolean;
  readonly isRefreshBlocked: boolean;
  readonly decimals: number | null;
}): LendingRepayEntry {
  const untrusted = input.isLoading || input.isError || input.isRefreshBlocked;
  // isFetching 只挡动作不挡展示：背景刷新期间手上这份仍是权威读回来的快照。
  const verifiedDebt = untrusted ? undefined : input.account?.positionFor(input.token).borrowValue;
  const actionable = untrusted || input.isFetching ? undefined : input.account;
  const availability = resolveRepayAvailability({
    accountMode: input.accountMode,
    account: actionable,
    token: input.token,
  });
  if (!availability.enabled)
    return { kind: "ineligible", reason: availability.reason, verifiedDebt };
  if (actionable === undefined || input.decimals === null) {
    return { kind: "ineligible", reason: "notReady", verifiedDebt };
  }
  const debt = actionable.positionFor(input.token);
  return { kind: "eligible", route: availability.route, debt, verifiedDebt: debt.borrowValue };
}
