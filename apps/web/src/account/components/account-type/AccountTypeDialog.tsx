import { useState, type JSX, type ReactNode } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import {
  useAccountContext,
  useAccountMode,
  useMasterAddress,
  type AccountAbstractionMode,
  type AccountType,
} from "@sigla/account";
import { accountTypeOf, walletCapabilitiesOf } from "@sigla/account/shell";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { Alert, AlertDescription } from "@sigla/uikit/ui/alert";
import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";
import { FieldLegend, FieldSet } from "@sigla/uikit/ui/field";
import { FlatButton, FlatDialogContent } from "@sigla/uikit/ui/flat";
import { RadioGroup } from "@sigla/uikit/ui/radio-group";

import { PhoneAppHandoff } from "@/account/components/paired-phone/PhoneAppHandoff";

import { RadioOptionRow } from "./RadioOptionRow";
import { useAccountTypeForm } from "./useAccountTypeForm";

const ACCOUNT_TYPES: ReadonlyArray<AccountType> = ["unified", "portfolioMargin", "manual"];

/** 自定义触发器（Portfolio 头部的「Account type」按钮）；缺省为交易页下单区的当前类型胶囊。 */
export type AccountTypeDialogTrigger = (props: {
  readonly onOpen: () => void;
  readonly disabled: boolean;
}) => ReactNode;

function ReadyAccountTypeDialog({
  currentMode,
  renderTrigger,
}: {
  currentMode: AccountAbstractionMode;
  renderTrigger: AccountTypeDialogTrigger | undefined;
}): JSX.Element {
  const { t } = useLingui();
  const { masterWallet } = useAccountContext();
  const masterAddress = useMasterAddress();
  const [isOpen, setIsOpen] = useState(false);
  const form = useAccountTypeForm({
    currentMode,
    onClose: () => setIsOpen(false),
  });
  // 配对手机签不了 userSetAbstraction ⇒ 交接态，不渲染 Confirm（SIGLA-1800）。
  const { canSignAccountModeChange } = walletCapabilitiesOf(masterWallet);
  const phoneHandoff = masterWallet !== null && !canSignAccountModeChange;
  const currentType = accountTypeOf(currentMode);
  const labels: Record<AccountType, string> = {
    unified: t`Unified`,
    portfolioMargin: t`Portfolio`,
    manual: t({ message: "Manual", context: "account-type" }),
  };
  const optionLabels: Record<AccountType, string> = {
    unified: t`Unified Account`,
    portfolioMargin: t`Portfolio Margin`,
    manual: t({ message: "Manual", context: "account-type" }),
  };
  const descriptions: Record<AccountType, string> = {
    unified: t`Each asset has one balance, shared by spot and perps. It backs all cross positions settled in that asset; perps can't use other assets as collateral.`,
    portfolioMargin: t`Spot and perps form one portfolio, and eligible assets such as HYPE and BTC can back perp positions without converting. You earn interest on idle assets and pay interest on borrowed ones. For advanced users seeking maximum capital efficiency.`,
    manual: t`Spot, perps, and each DEX keep separate balances, and cross margin applies within each DEX only. No daily action limit, so it suits market makers and high-volume bots.`,
  };

  const handleOpenChange = (nextOpen: boolean): void => {
    if (nextOpen) {
      form.actions.reset();
      setIsOpen(true);
      return;
    }
    if (!form.state.isPending) setIsOpen(false);
  };
  return (
    <Dialog open={isOpen} onOpenChange={handleOpenChange}>
      {renderTrigger === undefined ? (
        <FlatButton
          type="button"
          size="small"
          variant="secondary"
          className="flex-1"
          onClick={() => handleOpenChange(true)}
          data-testid="account-type-btn"
        >
          {labels[currentType]}
        </FlatButton>
      ) : (
        renderTrigger({ onOpen: () => handleOpenChange(true), disabled: false })
      )}
      <FlatDialogContent
        showCloseButton={!form.state.isPending}
        // 稿:751：超高时弹窗内滚动（max-h = 视口 − 48）
        className="max-h-[calc(100dvh-3rem)] overflow-y-auto"
        data-testid="account-type-dialog"
      >
        <DialogHeader>
          <DialogTitle>
            <Trans>Account Type</Trans>
          </DialogTitle>
          <DialogDescription>
            <Trans>Determines how collateral and margin are shared across your positions</Trans>
          </DialogDescription>
        </DialogHeader>
        {phoneHandoff ? (
          <PhoneAppHandoff address={masterAddress} testId="account-type-phone-handoff">
            <Trans>Changing account type needs a signature this browser session cannot send.</Trans>
          </PhoneAppHandoff>
        ) : (
          <>
            <FieldSet>
              <FieldLegend className="sr-only">
                <Trans>Account Type</Trans>
              </FieldLegend>
              <RadioGroup
                value={form.state.selected}
                className="gap-2"
                disabled={form.state.isPending}
                onValueChange={(value) => form.actions.select(value as AccountType)}
              >
                {ACCOUNT_TYPES.map((accountType) => (
                  <RadioOptionRow
                    key={accountType}
                    value={accountType}
                    label={optionLabels[accountType]}
                    description={descriptions[accountType]}
                    selected={form.state.selected === accountType}
                    current={currentType === accountType}
                    recommended={accountType === "unified"}
                    disabled={form.state.isPending}
                    data-testid={`account-type-option-${accountType}`}
                  />
                ))}
              </RadioGroup>
            </FieldSet>
            <DialogFooter>
              <Button
                type="button"
                variant="primary"
                disabled={!form.state.canConfirm}
                loading={form.state.isPending}
                onClick={form.actions.submit}
              >
                <Trans>Confirm</Trans>
              </Button>
            </DialogFooter>
            {form.state.selected === "portfolioMargin" ? (
              <Alert
                variant="destructive"
                className="bg-destructive/10 text-label border-0 px-3 py-2.5 text-center leading-4"
                data-testid="portfolio-margin-note"
              >
                <AlertDescription className="text-label col-span-2 justify-items-center text-center leading-4">
                  {t`Requires account value under $25M, and either account value over $10K or weighted volume over $5M.`}
                </AlertDescription>
              </Alert>
            ) : null}
          </>
        )}
      </FlatDialogContent>
    </Dialog>
  );
}

export function AccountTypeDialog({
  renderTrigger,
}: {
  readonly renderTrigger?: AccountTypeDialogTrigger;
} = {}): JSX.Element {
  const address = useMasterAddress();
  const mode = useAccountMode(address, ACTIVE_MARKET_DATA_DEMAND).data;

  if (mode !== undefined) {
    return <ReadyAccountTypeDialog currentMode={mode} renderTrigger={renderTrigger} />;
  }

  // 账户模式未就绪（未连接 / 读取中）：触发器置灰，不开空弹窗。
  if (renderTrigger !== undefined) {
    return <>{renderTrigger({ onOpen: () => undefined, disabled: true })}</>;
  }

  return (
    <FlatButton
      type="button"
      size="small"
      variant="secondary"
      className="flex-1"
      disabled
      data-testid="account-type-btn"
    >
      <Trans>Account Type</Trans>
    </FlatButton>
  );
}
