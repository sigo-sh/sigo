import { Trans, useLingui } from "@lingui/react/macro";

import { formatCapacityQuote, withThousands } from "@sigla/shared-kernel";
import { maskBalance } from "@sigla/trade-settings";
import { readInsertionHint } from "@sigla/uikit/lib/number-input";
import { Alert, AlertDescription, AlertTitle } from "@sigla/uikit/ui/alert";
import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@sigla/uikit/ui/field";
import { Input } from "@sigla/uikit/ui/input";
import { Textarea } from "@sigla/uikit/ui/textarea";
import { VAULT_CREATION_RULES } from "@sigla/vaults/shell";

import { useMaskBalances } from "@/account";

import { useAmountAdmissionGate } from "../../../numericAdmissionGate";
import { useVaultCreationForm } from "./useVaultCreationForm";
import { CreationTextIssueMessage, FundingIssueMessage } from "./VaultCreationFeedback";

interface CreateVaultDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

export function CreateVaultDialog({
  open,
  onOpenChange,
}: CreateVaultDialogProps): React.ReactElement {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && <CreateVaultDialogContent onCreated={() => onOpenChange(false)} />}
    </Dialog>
  );
}

function CreateVaultDialogContent({
  onCreated,
}: {
  readonly onCreated: () => void;
}): React.ReactElement {
  const { t } = useLingui();
  const maskBalances = useMaskBalances();
  const form = useVaultCreationForm(onCreated);
  const rules = VAULT_CREATION_RULES;
  const { guardChange, announcement } = useAmountAdmissionGate(
    rules.inputDecimals,
    t`Invalid value`,
  );

  return (
    <DialogContent
      draggable={false}
      showCloseButton={!form.isPending}
      onEscapeKeyDown={(event) => {
        if (form.isPending) event.preventDefault();
      }}
      onInteractOutside={(event) => {
        if (form.isPending) event.preventDefault();
      }}
    >
      <DialogHeader className="place-items-center text-center">
        <DialogTitle className="text-center">
          <Trans>Create Vault</Trans>
        </DialogTitle>
        <DialogDescription className="sr-only">
          <Trans>Configure vault basics before creating a vault.</Trans>
        </DialogDescription>
      </DialogHeader>

      <form className="flex flex-col gap-4" onSubmit={(event) => void form.handleSubmit(event)}>
        <FieldGroup>
          <Field data-invalid={form.nameAssessment.issue !== null} data-disabled={form.isPending}>
            <FieldLabel htmlFor="vault-name">
              <Trans>Vault name</Trans>
            </FieldLabel>
            <Input
              id="vault-name"
              data-testid="vault-create-name"
              value={form.name}
              placeholder={t`e.g. Alpha Momentum`}
              aria-invalid={form.nameAssessment.issue !== null}
              disabled={form.isPending}
              onChange={(event) => form.setName(event.target.value)}
            />
            <FieldError>
              <CreationTextIssueMessage field="name" assessment={form.nameAssessment} />
            </FieldError>
          </Field>

          <Field
            data-invalid={form.descriptionAssessment.issue !== null}
            data-disabled={form.isPending}
          >
            <FieldLabel htmlFor="vault-description">
              <Trans>Description</Trans>
            </FieldLabel>
            <Textarea
              id="vault-description"
              data-testid="vault-create-description"
              value={form.description}
              placeholder={t`Describe your strategy`}
              rows={3}
              aria-invalid={form.descriptionAssessment.issue !== null}
              disabled={form.isPending}
              onChange={(event) => form.setDescription(event.target.value)}
            />
            <FieldDescription>
              <Trans>The vault name and description are permanent and cannot be changed.</Trans>
            </FieldDescription>
            <FieldError>
              <CreationTextIssueMessage
                field="description"
                assessment={form.descriptionAssessment}
              />
            </FieldError>
          </Field>

          <Field
            data-invalid={form.fundingAssessment.issue !== null}
            data-disabled={form.isPending}
          >
            <FieldLabel htmlFor="vault-initial-deposit">
              <Trans>Initial deposit (USDC)</Trans>
            </FieldLabel>
            <Input
              id="vault-initial-deposit"
              data-testid="vault-create-deposit"
              inputMode="decimal"
              value={form.initialDeposit}
              placeholder="0.00"
              className="font-mono"
              aria-invalid={form.fundingAssessment.issue !== null}
              disabled={form.isPending}
              onChange={(event) =>
                guardChange(
                  form.initialDeposit,
                  event.target.value,
                  form.setInitialDeposit,
                  readInsertionHint(event.nativeEvent),
                )
              }
            />
            <span className="sr-only" role="status" aria-live="polite">
              {announcement}
            </span>
            <FieldDescription>
              <Trans>
                Deposit a minimum of {withThousands(rules.minimumDepositUsdc.toFixed())} USDC from
                your account.
              </Trans>
            </FieldDescription>
            <FieldDescription>
              <Trans>
                As the leader, you must maintain at least{" "}
                {withThousands(rules.leaderMinimumSharePercent.toFixed())}% of the liquidity in the
                vault.
              </Trans>
            </FieldDescription>
            <FieldDescription>
              <Trans>
                Leaders receive a {withThousands(rules.leaderProfitSharePercent.toFixed())}% profit
                share.
              </Trans>
            </FieldDescription>
            <FieldDescription>
              <Trans>
                Available balance in account:{" "}
                {maskBalance(
                  form.availableBalanceUsdc ? formatCapacityQuote(form.availableBalanceUsdc) : "--",
                  maskBalances,
                )}{" "}
                USDC
              </Trans>
            </FieldDescription>
            <FieldError>
              <FundingIssueMessage assessment={form.fundingAssessment} />
            </FieldError>
          </Field>
        </FieldGroup>

        <Alert variant="destructive">
          <AlertTitle>
            <Trans>Non-refundable creation fee</Trans>
          </AlertTitle>
          <AlertDescription>
            <Trans>
              The vault creation fee is {withThousands(rules.feeUsdc.toFixed())} USDC. This fee is
              not refunded even if you close the vault.
            </Trans>
          </AlertDescription>
        </Alert>

        <DialogFooter>
          <Button type="button" variant="secondary" disabled={form.isPending} onClick={onCreated}>
            <Trans>Cancel</Trans>
          </Button>
          <Button
            type="submit"
            data-testid="vault-create-submit"
            disabled={!form.canSubmit}
            loading={form.isPending}
          >
            <Trans>Create Vault</Trans>
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
