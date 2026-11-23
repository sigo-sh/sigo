// Explore › Earn 的四个 borrowLend 写动作 sheet（SIGLA-1048）——Supply / Withdraw / Borrow / Repay。
//
// 入参、MAX、校验与 payload 全走 `@sigla/lending` 包根，与 web 四个 Dialog 同一套：
// `use*Actions`（Agent Wallet 签 L1 `borrowLend`，经 Trading Write Intent 门）× `useLending*Form`
// （Amount Model 校验、MAX 提交 full / null 由协议精确取尽、数量按 weiDecimals 向下截断）。
// 本层只做装配与提交反馈：`run()` 落地 `LendingWriteReceipt`（ADR-0311），经 `useWriteReceiptPresenter`
// （sheet 面）呈现——受理 ⇒ 关 sheet 后 toast；未发出 / 被拒 / 结果不明 ⇒ 留 sheet、结果行落在本 sheet 里、
// 输入不丢（结果不明时提交已被内核锁住）。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import type { TradingWriteAction } from "@sigla/account";
import {
  useLendingBorrowActions,
  useLendingRepayActions,
  useLendingSupplyActions,
  useLendingWithdrawActions,
  type BorrowDialogOption,
  type LendingActionFactory,
  type LendingOperation,
  type LendingWriteBlocker,
  type LendingWriteReceipt,
  type RepayDialogOption,
  type SupplyDialogGroup,
  type WithdrawDialogOption,
} from "@sigla/lending";
import {
  lendingBorrowFormOf,
  lendingRepayFormOf,
  lendingSupplyFormOf,
  lendingWithdrawFormOf,
} from "@sigla/lending/shell";
import type { Address } from "@sigla/shared-kernel";
import { useRefreshSpotAccount } from "@sigla/spot";
import { useHideBalances } from "@sigla/trade-settings";

import { maskBalance } from "../../../platform/format/maskPnl";
import { useWriteReceiptPresenter } from "../../trade/useWriteReceiptPresenter";
import { admitDecimalAmountInput } from "../decimalAmountInput";
import {
  EarnAmountSheetView,
  type EarnAmountField,
  type EarnSubmitArea,
} from "./EarnAmountSheetView";
import { formatLendingWriteFeedback, lendingPreviousAccountMessage } from "./earnWriteCopy";

/** 一次打开的动作会话（由 `EarnActionSheet` 维护：换号 / token 失效即关）。 */
export interface EarnSheetSession {
  readonly address: Address | undefined;
  readonly selectedToken: number;
  readonly onSelectToken: (token: number) => void;
  /** 结果落地时会话是否仍属当前账户（换号后落地的结果只给「上一个账户」提示）。 */
  readonly isCurrentSession: () => boolean;
  /** 请持有者收起 sheet（提交成功）。 */
  readonly onClose: () => void;
  /** 请持有者收起 sheet 后进现货交易页（PM 还款滑点失败的手动兑换入口）。 */
  readonly onOpenMarket: (locator: string) => void;
}

/**
 * 金额草稿：输入值 + 提交意图档（手输 = `partial` 档，点 MAX = 取尽档，各动作档名同 `resolve*Intent`）。
 * 键入经 `admitDecimalAmountInput` 闸：被拒的那一键不算编辑（不清上一次的落地提示）。
 */
function useEarnAmountDraft<TKind extends string>(partialKind: TKind) {
  const [amount, setAmount] = useState("");
  const [kind, setKind] = useState<TKind>(partialKind);
  const clear = () => {
    setAmount("");
    setKind(partialKind);
  };
  const field = (input: {
    readonly label: string;
    readonly asset: string;
    readonly weiDecimals: number;
    /** MAX 回填值（`useLending*Form` 给出；MAX ≤ 0 或 unknown ⇒ undefined，不出 MAX）。 */
    readonly maxInputValue: string | undefined;
    readonly maxKind: TKind;
    /** 真正改了值才调（清上一次落地提示与 mutation 结果）。 */
    readonly onEdit: () => void;
  }): EarnAmountField => {
    const { maxInputValue } = input;
    return {
      label: input.label,
      asset: input.asset,
      value: amount,
      onChange: (text) => {
        const next = admitDecimalAmountInput(text, amount, input.weiDecimals);
        if (next === amount) return;
        setAmount(next);
        setKind(partialKind);
        input.onEdit();
      },
      onMax:
        maxInputValue === undefined
          ? undefined
          : () => {
              setAmount(maxInputValue);
              setKind(input.maxKind);
              input.onEdit();
            },
    };
  };
  return { amount, kind, clear, field };
}

/** 四个 sheet 共用的提交接线：回执 → sheet 面 presenter；受理关 sheet，其余留面出结果行。 */
function useLendingSheetSubmit(
  operation: LendingOperation,
  session: EarnSheetSession,
  actions: Pick<
    LendingActionFactory<unknown>,
    "reset" | "isPending" | "refreshBlocked" | "retryRefresh"
  >,
) {
  const { t, i18n } = useLingui();
  const presenter = useWriteReceiptPresenter({ surface: "sheet" });
  const resetOutcome = (): void => {
    presenter.clear();
    actions.reset();
  };
  const submit = (action: TradingWriteAction<LendingWriteReceipt, LendingWriteBlocker>) => {
    presenter.clear();
    void action.run().then((outcome) => {
      if (!outcome.ran) {
        presenter.presentBlocked(outcome.reason);
        return;
      }
      const receipt = outcome.result;
      if (!session.isCurrentSession()) {
        // 换号后才落地的结果：表单已不属于当前账户，只以 warning 提示去核对上一个账户（同 web），
        // 不再请持有者收起（那时在场的可能是别的 sheet）。授权类 effect 照常经 presenter 执行。
        presenter.present(
          { ...receipt, tone: "warning" },
          lendingPreviousAccountMessage(operation, i18n),
        );
        return;
      }
      if (presenter.present(receipt, formatLendingWriteFeedback(i18n, receipt)) === "close") {
        session.onClose();
      }
    });
  };
  const submitArea = (input: {
    readonly action: TradingWriteAction<LendingWriteReceipt, LendingWriteBlocker>;
    readonly valid: boolean;
    /** 金额 > MAX ⇒ 按钮 "Insufficient Funds" 置灰，不另显示错误行（官方 / ADR-0165 §6）。 */
    readonly insufficient: boolean;
  }): EarnSubmitArea => ({
    notice: presenter.notice,
    pending: actions.isPending,
    ...(actions.refreshBlocked
      ? {
          refreshBlocked: {
            onRetry: () => {
              void actions.retryRefresh();
            },
          },
        }
      : {}),
    confirm: {
      label: input.insufficient ? t`Insufficient Funds` : t`Confirm`,
      disabled: input.action.disabled || !input.valid,
      onPress: () => submit(input.action),
    },
  });
  return { resetOutcome, submitArea };
}

/**
 * 四个 sheet 的 infoRows 全是用户资金余额口径（供应 / 可取 / 可借 / 可还），Hide Balances 辖域统一遮。
 * `value` 未到时数量串是 `-- {asset}` 占位，不是「真有值」，不遮（同 `maskBalance` 约束②：没数据 ≠ 藏起来）。
 */
function quantity(text: string, value: BigNumber | undefined, hideBalances: boolean): string {
  return maskBalance(text, hideBalances && value !== undefined);
}

export function EarnSupplySheet({
  session,
  groups,
}: {
  readonly session: EarnSheetSession;
  /** Quote 组（Supply to Earn）在前、Collateral 组（Supply to Borrow）在后，由 Earn Tables 投影给出。 */
  readonly groups: ReadonlyArray<SupplyDialogGroup>;
}) {
  const { t } = useLingui();
  const hideBalances = useHideBalances();
  const actions = useLendingSupplyActions({
    refreshSpotBalances: useRefreshSpotAccount(session.address),
  });
  const sheet = useLendingSheetSubmit("supply", session, actions);
  const draft = useEarnAmountDraft<"exact" | "full">("exact");
  // MAX = 该 token 最新 Spot available（每次 render 由投影重算，Confirm 消费的总是最新值）。
  const form = lendingSupplyFormOf(groups, session.selectedToken, {
    amount: draft.amount,
    kind: draft.kind,
  });
  if (form === undefined) return null;
  const { target, validation } = form;
  const action = actions({ command: form.command });
  const roleTitle = (role: SupplyDialogGroup["role"]) =>
    role === "collateral" ? t`Supply to Borrow` : t`Supply to Earn`;

  return (
    <EarnAmountSheetView
      testID="earn-supply"
      title={roleTitle(target.role)}
      picker={{
        groups: groups.map((group) => ({
          key: group.role,
          label: roleTitle(group.role),
          options: group.options,
        })),
        selected: target.token,
        onSelect: (token) => {
          draft.clear();
          sheet.resetOutcome();
          session.onSelectToken(token);
        },
      }}
      field={draft.field({
        label: t`Amount`,
        asset: target.asset,
        weiDecimals: target.weiDecimals,
        maxInputValue: form.maxInputValue,
        maxKind: "full",
        onEdit: sheet.resetOutcome,
      })}
      infoRows={[
        {
          key: "available",
          label: t`Available Balance`,
          value: quantity(form.maxText, form.max, hideBalances),
        },
      ]}
      submit={sheet.submitArea({
        action,
        valid: validation.valid,
        insufficient: form.insufficient,
      })}
    />
  );
}

export function EarnWithdrawSheet({
  session,
  options,
}: {
  readonly session: EarnSheetSession;
  /** 全部 reserve（协议顺序），由 Earn Tables 投影给出。 */
  readonly options: ReadonlyArray<WithdrawDialogOption>;
}) {
  const { t } = useLingui();
  const hideBalances = useHideBalances();
  const actions = useLendingWithdrawActions({
    refreshSpotBalances: useRefreshSpotAccount(session.address),
  });
  const sheet = useLendingSheetSubmit("withdraw", session, actions);
  const draft = useEarnAmountDraft<"partial" | "full">("partial");
  // MAX = Available To Withdraw：Collateral 被借款锁住的部分不可取（官方 bundle `Se`）。
  const form = lendingWithdrawFormOf(options, session.selectedToken, {
    amount: draft.amount,
    kind: draft.kind,
  });
  if (form === undefined) return null;
  const { target, validation } = form;
  const action = actions({ command: form.command });

  return (
    <EarnAmountSheetView
      testID="earn-withdraw"
      title={t`Withdraw`}
      picker={{
        groups: [{ key: "all", options }],
        selected: target.token,
        onSelect: (token) => {
          draft.clear();
          sheet.resetOutcome();
          session.onSelectToken(token);
        },
      }}
      field={draft.field({
        label: t`Amount`,
        asset: target.asset,
        weiDecimals: target.weiDecimals,
        maxInputValue: form.maxInputValue,
        maxKind: "full",
        onEdit: sheet.resetOutcome,
      })}
      infoRows={[
        {
          key: "total-supplied",
          label: t`Total Supplied`,
          value: quantity(form.totalSuppliedText, target.yourSupplied, hideBalances),
        },
        {
          key: "available",
          label: t`Available to Withdraw`,
          value: quantity(form.maxText, form.max, hideBalances),
        },
      ]}
      // web 的 Available to Withdraw tooltip（触屏无 hover，且 sheet 内开 InfoSheet 会顶掉本 sheet）。
      note={target.role === "collateral" ? t`Repay borrows to withdraw collateral.` : undefined}
      submit={sheet.submitArea({
        action,
        valid: validation.valid,
        insufficient: form.insufficient,
      })}
    />
  );
}

export function EarnBorrowSheet({
  session,
  options,
}: {
  readonly session: EarnSheetSession;
  /** Borrow Table 的 Quote Reserve（协议顺序），由 Earn Tables 投影给出。 */
  readonly options: ReadonlyArray<BorrowDialogOption>;
}) {
  const { t } = useLingui();
  const hideBalances = useHideBalances();
  const actions = useLendingBorrowActions({
    refreshSpotBalances: useRefreshSpotAccount(session.address),
  });
  const sheet = useLendingSheetSubmit("borrow", session, actions);
  const draft = useEarnAmountDraft<"partial">("partial");
  // MAX = Max Borrow（Available To Borrow ÷ oraclePx）；点 MAX 只回填展示的量化额度，提交的永远是输入框里的
  // 显式额度（不再发 null——HL 按执行时上限借满，SIGLA-1398 包 I）。
  const form = lendingBorrowFormOf(options, session.selectedToken, { amount: draft.amount });
  if (form === undefined) return null;
  const { target, validation } = form;
  const action = actions({ command: form.command });

  return (
    <EarnAmountSheetView
      testID="earn-borrow"
      title={t`Borrow`}
      description={t`Borrow against your supplied collateral. To borrow, manually supply HYPE or BTC.`}
      picker={{
        groups: [{ key: "all", options }],
        selected: target.token,
        onSelect: (token) => {
          draft.clear();
          sheet.resetOutcome();
          session.onSelectToken(token);
        },
      }}
      field={draft.field({
        label: t`Amount`,
        asset: target.asset,
        weiDecimals: target.weiDecimals,
        maxInputValue: form.maxInputValue,
        maxKind: "partial",
        onEdit: sheet.resetOutcome,
      })}
      infoRows={[
        {
          key: "available",
          label: t`Available to Borrow`,
          value: quantity(form.maxText, form.max, hideBalances),
        },
      ]}
      submit={sheet.submitArea({
        action,
        valid: validation.valid,
        insufficient: form.insufficient,
      })}
    />
  );
}

export function EarnRepaySheet({
  session,
  options,
}: {
  readonly session: EarnSheetSession;
  /** 有借款的 token（Earn Tables `dialogs.repay`）。 */
  readonly options: ReadonlyArray<RepayDialogOption>;
}) {
  const { t, i18n } = useLingui();
  const hideBalances = useHideBalances();
  const actions = useLendingRepayActions({
    refreshSpotBalances: useRefreshSpotAccount(session.address),
  });
  const sheet = useLendingSheetSubmit("repay", session, actions);
  const draft = useEarnAmountDraft<"partial" | "max">("partial");
  // MAX = min(borrowed + 10^-wei, Spot available)（官方 bundle）；Spot 覆盖全债时提交 null 精确还清。
  const form = lendingRepayFormOf(options, session.selectedToken, {
    amount: draft.amount,
    kind: draft.kind,
  });
  if (form === undefined) return null;
  const { target, validation } = form;
  const action = actions({ command: form.command });
  const asset = target.asset;

  return (
    <EarnAmountSheetView
      testID="earn-repay"
      title={t`Repay`}
      description={i18n._(
        msg({ message: `Repay borrows from your ${ph({ asset })} available balance.` }),
      )}
      picker={{
        groups: [{ key: "all", options }],
        selected: target.token,
        onSelect: (token) => {
          draft.clear();
          sheet.resetOutcome();
          session.onSelectToken(token);
        },
      }}
      field={draft.field({
        label: t`Amount to Repay`,
        asset,
        weiDecimals: target.weiDecimals,
        maxInputValue: form.maxInputValue,
        maxKind: "max",
        onEdit: sheet.resetOutcome,
      })}
      infoRows={[
        {
          key: "total-borrowed",
          label: t`Total Borrowed`,
          value: quantity(form.totalBorrowedText, target.totalBorrowed, hideBalances),
        },
        {
          key: "available",
          label: t`Available to Repay`,
          value: quantity(form.maxText, form.max, hideBalances),
        },
      ]}
      submit={sheet.submitArea({
        action,
        valid: validation.valid,
        insufficient: form.insufficient,
      })}
    />
  );
}
