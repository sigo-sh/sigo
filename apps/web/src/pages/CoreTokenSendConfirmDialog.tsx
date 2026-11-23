/**
 * CoreTokenSendConfirmDialog —— Destination Pre-Transfer Check 停下时的显式确认框。
 *
 * 只有两种来由会走到这里：这笔转账要收费，或目的地从未在 HyperCore 发过交易。两者皆无时
 * 官方是一步完成，本框根本不出现。内容照官方：复核目的地与量化后的金额、费用行（读接口
 * 返回值，未知或为零则整行不渲染）、必勾的「这不是跨链提现」确认项。
 */
import { Trans } from "@lingui/react/macro";

import type { CoreTokenSendConfirmation } from "@sigla/funds";
import { withThousands } from "@sigla/shared-kernel";
import { Button } from "@sigla/uikit/ui/button";
import { Checkbox } from "@sigla/uikit/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";

import { FundingWalletError } from "@/pages/funding";

interface CoreTokenSendConfirmDialogProps {
  /** `null` = 没有待确认的这一笔，框不出现。 */
  readonly confirmation: CoreTokenSendConfirmation | null;
  readonly coin: string;
  readonly error: Error | null;
  readonly isPending: boolean;
  /** 上一次提交「结果未确认」：HL 可能已受理，同一待确认笔不得再发。 */
  readonly locked: boolean;
  readonly acknowledged: boolean;
  readonly onAcknowledgedChange: (acknowledged: boolean) => void;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

export function CoreTokenSendConfirmDialog({
  confirmation,
  coin,
  error,
  isPending,
  locked,
  acknowledged,
  onAcknowledgedChange,
  onCancel,
  onConfirm,
}: CoreTokenSendConfirmDialogProps) {
  return (
    <Dialog
      open={confirmation !== null}
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
    >
      <DialogContent data-testid="core-token-send-confirm-dialog">
        <DialogHeader>
          <DialogTitle>
            <Trans>Confirm transfer</Trans>
          </DialogTitle>
          <DialogDescription>
            <Trans>
              Review this transfer before signing. Transfers on HyperCore cannot be reversed.
            </Trans>
          </DialogDescription>
        </DialogHeader>
        {confirmation ? (
          <dl className="text-body-lg grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            <dt className="text-muted-foreground">
              <Trans context="recipient">To</Trans>
            </dt>
            <dd className="truncate font-mono" data-testid="core-token-send-confirm-destination">
              {confirmation.destination}
            </dd>
            <dt className="text-muted-foreground">
              <Trans>Amount</Trans>
            </dt>
            <dd data-testid="core-token-send-confirm-amount">{`${confirmation.amount} ${coin}`}</dd>
            {confirmation.feeUsdc ? (
              <>
                <dt className="text-muted-foreground">
                  <Trans>Activation fee</Trans>
                </dt>
                <dd data-testid="core-token-send-confirm-fee">
                  {`${withThousands(confirmation.feeUsdc.toFixed())} USDC`}
                </dd>
              </>
            ) : null}
          </dl>
        ) : null}
        {confirmation?.isNewDestination ? (
          <p className="text-muted-foreground text-label" data-testid="core-token-send-confirm-new">
            <Trans>
              This address has never sent a transaction on HyperCore. Double-check it before
              continuing.
            </Trans>
          </p>
        ) : null}
        <label className="text-label flex items-start gap-2">
          <Checkbox
            data-testid="core-token-send-confirm-acknowledge"
            checked={acknowledged}
            onCheckedChange={(next) => onAcknowledgedChange(next === true)}
          />
          <span>
            <Trans>
              I confirm this is not a cross-chain withdrawal address. Funds sent to an exchange or
              bridge address will be lost.
            </Trans>
          </span>
        </label>
        {error ? <FundingWalletError error={error} /> : null}
        <DialogFooter>
          <Button
            type="button"
            variant="primary"
            data-testid="core-token-send-confirm-submit"
            loading={isPending}
            disabled={!acknowledged || isPending || locked}
            onClick={onConfirm}
          >
            <Trans>Confirm and send</Trans>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
