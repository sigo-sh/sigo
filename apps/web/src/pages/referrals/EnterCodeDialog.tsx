/**
 * EnterCodeDialog —— `/referrals`「Enter Code」弹窗（SIGLA-1388），三态由读模型
 * `overview.enterCode` 给出，壳不裸算：
 * - `enterable`：输入框（只收字母数字、自动大写、≤20）+ Enter，提交 `setReferrer`
 * - `bound`：显示所用 code，Enter 恒 disabled
 * - `volumeLocked`：`cumVlm > $10,000` 文案，无输入框
 */
import type { JSX } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import {
  useEnterCodeAction,
  useReferralCodeInput,
  type EnterCodeAvailability,
} from "@sigla/referrals";
import { Button } from "@sigla/uikit/ui/button";
import { Dialog, DialogFooter, DialogHeader, DialogTitle } from "@sigla/uikit/ui/dialog";
import { FlatDialogContent } from "@sigla/uikit/ui/flat";
import { Input } from "@sigla/uikit/ui/input";

import { runWithWriteFeedback } from "@/account/components/account-activity/writeFeedback";

interface EnterCodeDialogProps {
  readonly availability: EnterCodeAvailability;
  readonly onClose: () => void;
}

export function EnterCodeDialog({ availability, onClose }: EnterCodeDialogProps): JSX.Element {
  const { t } = useLingui();
  const [code, onCodeInput] = useReferralCodeInput();
  const action = useEnterCodeAction({ code, availability });

  const submit = async (): Promise<void> => {
    const outcome = await runWithWriteFeedback(action, {
      success: (result) =>
        result.status === "success"
          ? { tone: "success", message: t`Referral code entered` }
          : { tone: "error", message: result.error },
      error: (error: unknown) => (error instanceof Error ? error.message : String(error)),
    });
    if (outcome?.ran === true && outcome.result.status === "success") onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <FlatDialogContent data-testid="enter-code-dialog">
        <DialogHeader>
          <DialogTitle>
            <Trans>Enter Code</Trans>
          </DialogTitle>
        </DialogHeader>

        {availability.kind === "bound" && (
          <p className="text-muted-foreground text-body-lg" data-testid="enter-code-bound">
            <Trans>You are using code {availability.code}.</Trans>
          </p>
        )}
        {availability.kind === "volumeLocked" && (
          <p className="text-muted-foreground text-body-lg" data-testid="enter-code-locked">
            <Trans>You cannot enter a code after &gt;$10,000 in volume.</Trans>
          </p>
        )}
        {availability.kind === "enterable" && (
          <Input
            autoComplete="off"
            data-testid="enter-code-input"
            aria-label={t`Referral code`}
            placeholder={t`Enter a referral code`}
            value={code}
            onChange={(event) => onCodeInput(event.target.value)}
          />
        )}

        <DialogFooter>
          <Button
            type="button"
            className="flex-1"
            data-testid="enter-code-submit"
            disabled={availability.kind !== "enterable" || action.disabled}
            loading={action.isPending}
            onClick={() => void submit()}
          >
            <Trans>Enter</Trans>
          </Button>
        </DialogFooter>
      </FlatDialogContent>
    </Dialog>
  );
}
