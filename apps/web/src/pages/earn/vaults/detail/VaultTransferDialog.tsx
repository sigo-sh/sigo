import { useId, useState } from "react";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import {
  asAddress,
  formatCapacityQuote,
  formatDateTime,
  formatInputQuote,
  withThousands,
} from "@sigla/shared-kernel";
import { maskBalance } from "@sigla/trade-settings";
import { readInsertionHint } from "@sigla/uikit/lib/number-input";
import { Alert, AlertDescription } from "@sigla/uikit/ui/alert";
import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";
import { Field, FieldError, FieldGroup, FieldLabel } from "@sigla/uikit/ui/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@sigla/uikit/ui/input-group";
import type { VaultDetail, VaultTransferIntent } from "@sigla/vaults";
import { vaultTransferAmountModel } from "@sigla/vaults/shell";

import { useMaskBalances } from "@/account";
import { UnconfirmedWriteNotice } from "@/platform/wallet/UnconfirmedWriteNotice";

import { useAmountAdmissionGate } from "../../../numericAdmissionGate";
import { useNow } from "./useNow";

export type VaultTransferMode = "deposit" | "withdraw";

interface VaultTransferDialogProps {
  readonly detail: VaultDetail;
  readonly mode: VaultTransferMode;
  readonly availableDepositUsdc: BigNumber | null;
  readonly isTransferPending: boolean;
  /** 上一次存取「结果未确认」：HL 可能已受理，关闭重开之前不得再发。 */
  readonly isTransferUnconfirmed: boolean;
  readonly onTransfer: (intent: VaultTransferIntent) => void;
  readonly onClose: () => void;
  readonly onCloseAutoFocus?: (event: Event) => void;
}

export function VaultTransferDialog({
  detail,
  mode,
  availableDepositUsdc,
  isTransferPending,
  isTransferUnconfirmed,
  onTransfer,
  onClose,
  onCloseAutoFocus,
}: VaultTransferDialogProps): React.ReactElement {
  const { i18n, t } = useLingui();
  const amountInputId = useId();
  const [amount, setAmount] = useState("");
  const hidden = useMaskBalances();
  const isDeposit = mode === "deposit";
  const now = useNow();
  const {
    inputDecimals,
    maximum,
    minimumDepositUsd,
    issue: amountIssue,
    lockupUntil,
    lockupDays,
    vaultAllows,
  } = vaultTransferAmountModel({ detail, isDeposit, availableDepositUsdc, amount, nowMs: now });
  const { guardChange, announcement } = useAmountAdmissionGate(inputDecimals, t`Invalid value`);
  const unlockAt = lockupUntil === null ? undefined : formatDateTime(lockupUntil, i18n.locale);
  const canSubmit =
    maximum !== null &&
    amountIssue === null &&
    !isTransferPending &&
    !isTransferUnconfirmed &&
    vaultAllows;
  const vaultName = detail.name;
  const vaultShortName = vaultName === "Hyperliquidity Provider (HLP)" ? "HLP" : vaultName;

  const submit = (): void => {
    if (!canSubmit) return;
    onTransfer({ vaultAddress: asAddress(detail.id), isDeposit, usd: amount });
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        data-testid="vault-transfer-dialog"
        onCloseAutoFocus={onCloseAutoFocus}
        // eslint-disable-next-line no-restricted-syntax -- 本页740px需全宽底部抽屉，640–767解除桌面宽度；768起保留原default档位（ADR-0166移动特例）。
        className="sm:max-md:rounded-t-container sm:max-md:inset-x-0 sm:max-md:top-auto sm:max-md:bottom-0 sm:max-md:max-w-none sm:max-md:translate-x-0 sm:max-md:translate-y-0 sm:max-md:rounded-b-none"
      >
        <DialogHeader>
          <DialogTitle>{isDeposit ? <Trans>Deposit</Trans> : <Trans>Withdraw</Trans>}</DialogTitle>
          <DialogDescription>
            {isDeposit ? (
              <Trans>
                Deposit funds to {vaultName}. The deposit lock-up period is{" "}
                <Plural value={lockupDays} one="# day" other="# days" />.
              </Trans>
            ) : (
              <Trans>Withdraw funds from {vaultName}.</Trans>
            )}
          </DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field data-invalid={amount !== "" && amountIssue !== null}>
            <FieldLabel htmlFor={amountInputId}>
              <Trans>Amount</Trans>
            </FieldLabel>
            <InputGroup>
              <InputGroupInput
                id={amountInputId}
                data-testid="vault-transfer-amount"
                inputMode="decimal"
                placeholder={t`Amount`}
                value={amount}
                aria-invalid={amount !== "" && amountIssue !== null}
                onChange={(event) =>
                  guardChange(
                    amount,
                    event.target.value,
                    setAmount,
                    readInsertionHint(event.nativeEvent),
                  )
                }
              />
              <InputGroupAddon align="inline-end">
                <InputGroupButton
                  aria-label={t`MAX`}
                  data-testid="vault-transfer-max"
                  disabled={maximum === null}
                  onClick={() => {
                    if (maximum !== null)
                      setAmount(maximum.isZero() ? "" : formatInputQuote(maximum));
                  }}
                >
                  <Trans>MAX</Trans>:{" "}
                  {maximum === null ? "--" : maskBalance(formatCapacityQuote(maximum), hidden)}{" "}
                  <Trans>USDC</Trans>
                </InputGroupButton>
              </InputGroupAddon>
            </InputGroup>
            <span className="sr-only" role="status" aria-live="polite">
              {announcement}
            </span>
            {(amountIssue === "below-deposit-minimum" ||
              (maximum !== null && amountIssue === "exceeds-maximum")) && (
              <FieldError>
                {amountIssue === "below-deposit-minimum" && (
                  <Trans>
                    Minimum deposit is {withThousands(minimumDepositUsd.toFixed())} USDC.
                  </Trans>
                )}
                {amountIssue === "exceeds-maximum" && (
                  <Trans>Amount exceeds available balance.</Trans>
                )}
              </FieldError>
            )}
          </Field>
        </FieldGroup>
        {unlockAt !== undefined && (
          <p
            className="text-muted-foreground text-label"
            data-testid="vault-transfer-lockup-warning"
          >
            <Trans>
              Withdrawals are disabled for a lockup period after each deposit. You can withdraw
              after {unlockAt}.
            </Trans>
          </p>
        )}
        {isTransferUnconfirmed && <UnconfirmedWriteNotice />}
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
          <Button
            type="button"
            data-testid="vault-transfer-submit"
            loading={isTransferPending}
            disabled={!canSubmit}
            onClick={submit}
          >
            {isDeposit ? <Trans>Deposit</Trans> : <Trans>Withdraw</Trans>}
          </Button>
        </DialogFooter>
        {isDeposit && (
          <Alert variant="destructive-banner" className="rounded-container text-left">
            <AlertDescription className="justify-items-start">
              <Trans>
                The {vaultShortName} vault uses active trading strategies that carry risk. Returns
                are not guaranteed, and you may lose some or all of your deposit. There is no
                compensation in case of loss. By continuing, you confirm that you understand and
                accept these risks.
              </Trans>
            </AlertDescription>
          </Alert>
        )}
      </DialogContent>
    </Dialog>
  );
}
