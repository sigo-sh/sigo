import type BigNumber from "bignumber.js";

import type { AccountAbstractionMode } from "@sigla/account";

import type { EarnRepayRoute } from "../../domain/earnActionEligibility";
import type { LendingAccountState } from "../../domain/LendingModels";
import { projectRepayDialogOption, type RepayDialogOption } from "../earnTables";
import { resolveLendingRepayEntry, type LendingRepayEntry } from "./repayEntry";

/**
 * Trade 页 spot 行单 token Repay 入口（入口判定 + 选项投影 + 开窗前复核，纯函数经 `/shell`）：与 Earn 页同一 Earn Action Eligibility 口径
 * 与同一 Repay 选项投影（MAX = min(borrowed + 10^-wei, Spot available)）。加载 / 刷新 / 失败 / 回读被挡 /
 * 精度未知一律 fail closed。
 */
export function lendingRepayEntryView(input: {
  readonly accountMode: AccountAbstractionMode | undefined;
  readonly accountState:
    | {
        readonly data: LendingAccountState | undefined;
        readonly isLoading: boolean;
        readonly isFetching: boolean;
        readonly isError: boolean;
      }
    | undefined;
  readonly isRefreshBlocked: boolean;
  readonly token: number;
  readonly asset: string;
  /** token `weiDecimals`；未知 ⇒ null（入口 fail closed、不出选项）。 */
  readonly decimals: number | null;
  readonly spotAvailable: BigNumber | undefined;
}): {
  readonly entry: LendingRepayEntry;
  /** Repay 弹窗选项（精度未知 ⇒ undefined）。 */
  readonly option: RepayDialogOption | undefined;
  /** 开窗前按刚权威重读的账户状态复核：可还 ⇒ 路由，否则 undefined。 */
  readonly reverify: (account: LendingAccountState | undefined) => EarnRepayRoute | undefined;
} {
  const entry = resolveLendingRepayEntry({
    accountMode: input.accountMode,
    account: input.accountState?.data,
    token: input.token,
    isLoading: input.accountState?.isLoading ?? true,
    isFetching: input.accountState?.isFetching ?? false,
    isError: input.accountState?.isError ?? false,
    isRefreshBlocked: input.isRefreshBlocked,
    decimals: input.decimals,
  });
  const option =
    input.decimals === null
      ? undefined
      : projectRepayDialogOption({
          token: input.token,
          asset: input.asset,
          weiDecimals: input.decimals,
          borrowed: entry.verifiedDebt,
          spotAvailable: input.spotAvailable,
        });
  const reverify = (account: LendingAccountState | undefined): EarnRepayRoute | undefined => {
    const refreshed = resolveLendingRepayEntry({
      accountMode: input.accountMode,
      account,
      token: input.token,
      isLoading: false,
      isFetching: false,
      isError: false,
      isRefreshBlocked: false,
      decimals: input.decimals,
    });
    return refreshed.kind === "eligible" ? refreshed.route : undefined;
  };
  return { entry, option, reverify };
}
