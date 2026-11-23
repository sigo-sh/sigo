/**
 * CreateCodeDialog —— `/referrals`「Create Code」弹窗（SIGLA-1388），按 `referrerState.stage` 分三形：
 * - `needToCreateCode`：输入框（字母数字、自动大写、≤20）+ Create；`registerReferrer` **永久不可逆**，
 *   提交前走 `useRequiredWriteConfirmationAction` 二次确认（无条件闸）
 * - `needToTrade`：还需成交量提示
 * - `ready`：Sigla 自己的 `/join/<code>` 链接 + 复制
 * 分成百分比取 `/shell` 的 `resolveReferralBenefits`（`benefits` 缺席时回落官方默认 10% / 4%），不写死。
 */
import type { JSX } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Copy } from "lucide-react";

import { useRequiredWriteConfirmationAction } from "@sigla/account";
import { useCreateCodeAction, useReferralCodeInput, type ReferrerState } from "@sigla/referrals";
import { resolveReferralBenefits } from "@sigla/referrals/shell";
// 保留调用名：Lingui 占位符注释记的是调用表达式（改名即 .po 漂移）。
import { formatOfficialUsd as formatReferralUsd } from "@sigla/shared-kernel";
import { Button } from "@sigla/uikit/ui/button";
import { Dialog, DialogFooter, DialogHeader, DialogTitle } from "@sigla/uikit/ui/dialog";
import { FlatDialogContent } from "@sigla/uikit/ui/flat";
import { Input } from "@sigla/uikit/ui/input";

import { runWithWriteFeedback } from "@/account/components/account-activity/writeFeedback";
import { publicWebOrigin } from "@/platform/shell/env";

import { formatBenefitPercent } from "./formatBenefitPercent";

interface CreateCodeDialogProps {
  readonly state: ReferrerState;
  readonly onClose: () => void;
}

export function CreateCodeDialog({ state, onClose }: CreateCodeDialogProps): JSX.Element {
  const { t } = useLingui();
  const [code, onCodeInput] = useReferralCodeInput();
  const createAction = useCreateCodeAction({ code, state });
  const benefits = resolveReferralBenefits(state);

  const guarded = {
    ...createAction,
    run: async () =>
      (await runWithWriteFeedback(createAction, {
        success: (result) =>
          result.status === "success"
            ? { tone: "success", message: t`Referral code created` }
            : { tone: "error", message: result.error },
        error: (error: unknown) => (error instanceof Error ? error.message : String(error)),
      })) ?? { ran: false as const },
  };
  const confirmation = useRequiredWriteConfirmationAction(guarded);

  const create = async (): Promise<void> => {
    const outcome = await confirmation.action.run();
    if (outcome.ran && outcome.result.status === "success") onClose();
  };

  const joinLink = state.stage === "ready" ? `${publicWebOrigin}/join/${state.code}` : "";

  return (
    <>
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <FlatDialogContent data-testid="create-code-dialog">
          <DialogHeader>
            <DialogTitle>
              <Trans>Create Code</Trans>
            </DialogTitle>
          </DialogHeader>

          {state.stage === "needToTrade" && (
            <p className="text-muted-foreground text-body-lg" data-testid="create-code-need-trade">
              <Trans>
                You need to trade {formatReferralUsd(state.requiredVlm)} in volume to create a
                referral code.
              </Trans>
            </p>
          )}

          {state.stage === "needToCreateCode" && (
            <>
              <p className="text-muted-foreground text-body-lg">
                <Trans>This referral code is permanent and unique to you. Choose wisely.</Trans>
              </p>
              <Input
                autoComplete="off"
                data-testid="create-code-input"
                aria-label={t`Referral code`}
                value={code}
                onChange={(event) => onCodeInput(event.target.value)}
              />
            </>
          )}

          {state.stage === "ready" && (
            <div className="flex flex-col gap-2">
              <p className="text-body-lg" data-testid="create-code-ready-code">
                <Trans>Your code: {state.code}</Trans>
              </p>
              <div className="flex items-center gap-2">
                <a
                  href={joinLink}
                  target="_blank"
                  rel="noreferrer"
                  data-testid="create-code-join-link"
                  className="text-primary text-label min-w-0 flex-1 break-all hover:underline"
                >
                  {joinLink}
                </a>
                <Button
                  type="button"
                  size="small"
                  variant="secondary"
                  aria-label={t`Copy referral link`}
                  leftIcon={<Copy />}
                  onClick={() => void navigator.clipboard?.writeText(joinLink)}
                />
              </div>
            </div>
          )}

          {state.stage !== "needToTrade" && (
            <p className="text-muted-foreground text-label" data-testid="create-code-benefits">
              <Trans>
                You earn {formatBenefitPercent(benefits.referrerKeepPercent)}% of the fees paid by
                traders you refer, and they receive a{" "}
                {formatBenefitPercent(benefits.referralDiscountPercent)}% fee discount.
              </Trans>
            </p>
          )}

          {state.stage === "needToCreateCode" && (
            <DialogFooter>
              <Button
                type="button"
                className="flex-1"
                data-testid="create-code-submit"
                disabled={confirmation.action.disabled}
                loading={createAction.isPending}
                onClick={() => void create()}
              >
                <Trans>Create</Trans>
              </Button>
            </DialogFooter>
          )}
        </FlatDialogContent>
      </Dialog>

      <Dialog
        open={confirmation.isOpen}
        onOpenChange={(open) => {
          if (!open) confirmation.cancel();
        }}
      >
        <FlatDialogContent data-testid="create-code-confirm-dialog">
          <DialogHeader>
            <DialogTitle>
              <Trans>Create referral code {code}?</Trans>
            </DialogTitle>
          </DialogHeader>
          <p className="text-muted-foreground text-body-lg">
            <Trans>This cannot be changed or undone.</Trans>
          </p>
          <DialogFooter>
            <Button
              type="button"
              className="flex-1"
              data-testid="create-code-confirm"
              onClick={confirmation.confirm}
            >
              <Trans>Confirm</Trans>
            </Button>
          </DialogFooter>
        </FlatDialogContent>
      </Dialog>
    </>
  );
}
