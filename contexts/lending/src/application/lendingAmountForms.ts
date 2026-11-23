import type BigNumber from "bignumber.js";

import { formatLendingDialogQuantity, lendingMaxInputValue } from "../domain/earnQuantityFormat";
import { resolveBorrowIntent, type BorrowIntentResult } from "./borrow/borrowAmount";
import type {
  BorrowDialogOption,
  RepayDialogOption,
  SupplyDialogGroup,
  SupplyDialogOption,
  WithdrawDialogOption,
} from "./earnTables";
import type { LendingOperationCommand } from "./lendingWriteReceipt";
import { resolveRepayIntent, type RepayIntentResult } from "./repay/repayAmount";
import { resolveSupplyIntent, type SupplyIntentResult } from "./supply/supplyAmount";
import { resolveWithdrawIntent, type WithdrawIntentResult } from "./withdraw/withdrawAmount";

/**
 * Earn 四个金额弹窗 / sheet 的表单投影（两壳共用，纯函数经 `/shell`）：选中项 + 金额草稿 → Amount Model 校验、提交命令、
 * MAX 回填值与信息行数量串。草稿状态（输入值 / 手输或 MAX 档）与键入闸归壳；提交走写动作工厂，不在这里。
 * 每次 render 由最新投影重算，Confirm 消费的总是最新余额 / 额度。
 */
export interface LendingAmountForm<TOption, TValidation, TCommand> {
  readonly target: TOption;
  readonly validation: TValidation;
  /** 校验通过的提交命令（交给 `actions({ command })`）；不合法 ⇒ undefined。 */
  readonly command: TCommand | undefined;
  /** 金额 > MAX ⇒ 按钮 "Insufficient Funds" 置灰，不另显示错误行（官方 / ADR-0165 §6）。 */
  readonly insufficient: boolean;
  /** MAX 上限；unknown ⇒ undefined。 */
  readonly max: BigNumber | undefined;
  /** MAX 回填输入框的值（max > 0 才有，按 weiDecimals 向下截断补零）。 */
  readonly maxInputValue: string | undefined;
  /** MAX / 可用额度信息行 `<数量> <ticker>`（按 weiDecimals 截断补零）；unknown ⇒ `-- <ticker>`。 */
  readonly maxText: string;
}

/** Supply 下拉项展示：带 Spot available 的去尾零数量串（官方下拉不定位数）。 */
export interface SupplyDialogDisplayOption extends SupplyDialogOption {
  readonly spotAvailableText: string;
}

export interface SupplyDialogDisplayGroup {
  readonly role: SupplyDialogGroup["role"];
  readonly options: ReadonlyArray<SupplyDialogDisplayOption>;
}

function maxFields(
  max: BigNumber | undefined,
  token: { readonly weiDecimals: number; readonly asset: string },
) {
  return {
    max,
    maxInputValue:
      max === undefined || !max.isGreaterThan(0)
        ? undefined
        : lendingMaxInputValue(max, token.weiDecimals),
    maxText: formatLendingDialogQuantity(max, token, "fixed"),
  };
}

function commandOf<TIntent>(
  target: { readonly token: number; readonly asset: string },
  validation: { readonly valid: true; readonly intent: TIntent } | { readonly valid: false },
) {
  return validation.valid
    ? { token: target.token, asset: target.asset, intent: validation.intent }
    : undefined;
}

/** Supply：MAX = 该 token 最新 Spot available；点 MAX 提交 full。 */
export function lendingSupplyFormOf(
  groups: ReadonlyArray<SupplyDialogGroup>,
  selectedToken: number,
  draft: { readonly amount: string; readonly kind: "exact" | "full" },
):
  | (LendingAmountForm<
      SupplyDialogOption,
      SupplyIntentResult,
      LendingOperationCommand<"supply">
    > & {
      /** Quote 组（Supply to Earn）在前、Collateral 组（Supply to Borrow）在后。 */
      readonly groups: ReadonlyArray<SupplyDialogDisplayGroup>;
    })
  | undefined {
  const target = groups
    .flatMap((group) => group.options)
    .find((option) => option.token === selectedToken);
  if (target === undefined) return undefined;
  const available = target.spotAvailable;
  const validation = resolveSupplyIntent(
    draft.kind === "full"
      ? { kind: "full", available }
      : { kind: "exact", input: draft.amount, available },
  );
  return {
    target,
    validation,
    command: commandOf(target, validation),
    insufficient: !validation.valid && validation.error === "overBalance",
    ...maxFields(available, target),
    groups: groups.map((group) => ({
      role: group.role,
      options: group.options.map((option) => ({
        ...option,
        spotAvailableText: formatLendingDialogQuantity(option.spotAvailable, option, "trimmed"),
      })),
    })),
  };
}

/** Withdraw：MAX = Available To Withdraw（Collateral 被借款锁住的部分不可取）；点 MAX 提交 full。 */
export function lendingWithdrawFormOf(
  options: ReadonlyArray<WithdrawDialogOption>,
  selectedToken: number,
  draft: { readonly amount: string; readonly kind: "partial" | "full" },
):
  | (LendingAmountForm<
      WithdrawDialogOption,
      WithdrawIntentResult,
      LendingOperationCommand<"withdraw">
    > & {
      /** 信息行 Total Supplied。 */
      readonly totalSuppliedText: string;
    })
  | undefined {
  const target = options.find((option) => option.token === selectedToken);
  if (target === undefined) return undefined;
  const max = target.availableToWithdraw;
  const validation = resolveWithdrawIntent(
    draft.kind === "full"
      ? { kind: "full", availableToWithdraw: max }
      : { kind: "partial", input: draft.amount, availableToWithdraw: max },
  );
  return {
    target,
    validation,
    command: commandOf(target, validation),
    insufficient: !validation.valid && validation.error === "overAvailable",
    ...maxFields(max, target),
    totalSuppliedText: formatLendingDialogQuantity(target.yourSupplied, target, "fixed"),
  };
}

/**
 * Borrow：MAX = Max Borrow（Available To Borrow ÷ oraclePx）；点 MAX 只回填展示的量化额度，提交的永远是
 * 输入框里的显式额度（SIGLA-1398 包 I）。
 */
export function lendingBorrowFormOf(
  options: ReadonlyArray<BorrowDialogOption>,
  selectedToken: number,
  draft: { readonly amount: string },
):
  | LendingAmountForm<BorrowDialogOption, BorrowIntentResult, LendingOperationCommand<"borrow">>
  | undefined {
  const target = options.find((option) => option.token === selectedToken);
  if (target === undefined) return undefined;
  const max = target.maxBorrow;
  const validation = resolveBorrowIntent({ kind: "partial", input: draft.amount, maxBorrow: max });
  return {
    target,
    validation,
    command: commandOf(target, validation),
    insufficient: !validation.valid && validation.error === "overAvailable",
    ...maxFields(max, target),
  };
}

/** Repay（非 Portfolio Margin）：MAX = min(borrowed + 10^-wei, Spot available)；点 MAX 提交 max 档。 */
export function lendingRepayFormOf(
  options: ReadonlyArray<RepayDialogOption>,
  selectedToken: number,
  draft: { readonly amount: string; readonly kind: "partial" | "max" },
):
  | (LendingAmountForm<RepayDialogOption, RepayIntentResult, LendingOperationCommand<"repay">> & {
      /** 信息行 Total Borrowed。 */
      readonly totalBorrowedText: string;
    })
  | undefined {
  const target = options.find((option) => option.token === selectedToken);
  if (target === undefined) return undefined;
  const validation = resolveRepayIntent(
    draft.kind === "max"
      ? { kind: "max", capacity: target.capacity }
      : { kind: "partial", input: draft.amount, capacity: target.capacity },
  );
  return {
    target,
    validation,
    command: commandOf(target, validation),
    insufficient: !validation.valid && validation.error === "overAvailable",
    ...maxFields(target.maxRepay, target),
    totalBorrowedText: formatLendingDialogQuantity(target.totalBorrowed, target, "fixed"),
  };
}
