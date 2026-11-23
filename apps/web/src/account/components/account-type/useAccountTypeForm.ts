import { useState } from "react";
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";

import {
  useChangeAccountType,
  type AccountAbstractionMode,
  type AccountType,
} from "@sigla/account";
import {
  accountTypeOf,
  AccountTypeSwitchRejectedError,
  accountTypeSwitchRequirements,
} from "@sigla/account/shell";
import { useRefreshPerpsAccounts } from "@sigla/perps";
import { useRefreshSpotAccounts } from "@sigla/spot";
import { formatWriteError } from "@sigla/trading-kernel/headless";
import { submitToast } from "@sigla/uikit/ui/submit-toast";

interface UseAccountTypeFormOptions {
  currentMode: AccountAbstractionMode;
  onClose: () => void;
}

interface AccountTypeFormState {
  selected: AccountType;
  isPending: boolean;
  canConfirm: boolean;
}

interface AccountTypeFormActions {
  select: (accountType: AccountType) => void;
  reset: () => void;
  submit: () => void;
}

export interface AccountTypeForm {
  state: AccountTypeFormState;
  actions: AccountTypeFormActions;
}

export function useAccountTypeForm({
  currentMode,
  onClose,
}: UseAccountTypeFormOptions): AccountTypeForm {
  const { i18n } = useLingui();
  const refreshPerpsAccountReads = useRefreshPerpsAccounts();
  const refreshSpotAccounts = useRefreshSpotAccounts();
  const update = useChangeAccountType(currentMode);
  const currentType = accountTypeOf(currentMode);
  const [selected, setSelected] = useState<AccountType>(currentType);
  const reset = (): void => setSelected(currentType);

  const submit = (): void => {
    if (selected === currentType || update.isPending) return;

    const submittedType = selected;
    void submitToast<boolean>({
      loading: i18n._(msg`Submitting…`),
      run: async () => {
        const didUpdate = await update.mutateAsync(submittedType);
        if (!didUpdate) return false;
        await Promise.all([refreshPerpsAccountReads(["account"]), refreshSpotAccounts()]);
        return true;
      },
      resolve: () => ({ tone: "success", message: i18n._(msg`Account type updated`) }),
      resolveError: (error) =>
        error instanceof AccountTypeSwitchRejectedError
          ? accountTypeSwitchRejectMessage(error, currentMode, submittedType, i18n)
          : formatWriteError(error, i18n, msg`Account type update failed`),
    }).then((didUpdate) => {
      if (didUpdate) onClose();
    });
  };

  return {
    state: {
      selected,
      isPending: update.isPending,
      canConfirm: selected !== currentType && !update.isPending,
    },
    actions: { select: setSelected, reset, submit },
  };
}

/**
 * L1 切换拒单 → 本地化提示（SIGLA-1016）。HL 原文不说具体卡在哪项，故按本次起点 → 目标
 * 列出需满足的全部条件（CONTEXT.md「切换前置条件」），不透传 HL 原文。
 */
function accountTypeSwitchRejectMessage(
  error: AccountTypeSwitchRejectedError,
  from: AccountAbstractionMode,
  to: AccountType,
  i18n: I18n,
): string {
  if (error.kind === "portfolioMarginIneligible") {
    return i18n._(msg`Portfolio Margin requires account value of $10K or trading volume of $5M.`);
  }
  return accountTypeSwitchRequirements(from, to).includes("noLending")
    ? i18n._(
        msg`Before switching to Portfolio Margin, close all positions, open orders and active TWAP orders, repay borrows and withdraw assets supplied to Earn.`,
      )
    : i18n._(
        msg`Close all positions, open orders and active TWAP orders before switching account type.`,
      );
}
