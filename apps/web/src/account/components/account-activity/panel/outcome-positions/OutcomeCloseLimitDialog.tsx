/**
 * OutcomeCloseLimitDialog —— 持仓行「Limit」限价平仓弹窗（SIGLA-1454）。
 *
 * 镜像 `OutcomeConvertDialog` 的分工：自带 `Dialog`/`DialogTrigger`，价格 state 与写动作就近
 * 持有在本组件（每行一个独立实例，不与其余行共享 mutation）。卖出份额恒为 `availableSize`
 * （不可编辑，AC：对话框只收价格输入）；价格裁决复用下单面同一条量化/校验门
 * （`assessOutcomeCloseLimitDraft`），非法 / 越界价格直接拦截并在输入框下方提示。
 */
import { useState, type JSX } from "react";
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import {
  useOutcomeCloseRowLimitAction,
  type OutcomeCloseLimitIssue,
  type OutcomeMarket,
  type OutcomeSide,
} from "@sigla/outcome";
import { assessOutcomeCloseLimitDraft } from "@sigla/outcome/shell";
import { centsToUnitPrice } from "@sigla/shared-kernel";
import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@sigla/uikit/ui/dialog";
import { InputGroup, InputGroupAddon, InputGroupText } from "@sigla/uikit/ui/input-group";

import { useWriteSurfaceLifecycle } from "../../useWriteSurfaceLifecycle";
import { WriteSurfaceNotice } from "../../WriteSurfaceNotice";
import { OutcomeNumberInput } from "./OutcomeNumberInput";
import { useOutcomeCloseReceiptPresenter } from "./useOutcomeCloseReceiptPresenter";

/**
 * 字段级错误文案——Record 穷举（内核新增可提示问题码时编译期补齐）；哪些 blocker 只驱动 disabled
 * 不提示，由内核 `assessOutcomeCloseLimitDraft` 裁决。
 */
const ISSUE_MESSAGES: Record<OutcomeCloseLimitIssue, MessageDescriptor> = {
  invalidPrice: msg`Enter a valid price between 0 and 1`,
  insufficientBalance: msg`Insufficient shares`,
  belowMinNotional: msg`Order value is below the minimum`,
};

export interface OutcomeCloseLimitDialogProps {
  readonly market: OutcomeMarket;
  readonly outcomeSide: OutcomeSide;
  readonly availableSize: BigNumber;
  readonly marketLabel: string;
  readonly sideLabel: string | null;
}

export function OutcomeCloseLimitDialog({
  market,
  outcomeSide,
  availableSize,
  marketLabel,
  sideLabel,
}: OutcomeCloseLimitDialogProps): JSX.Element {
  const { i18n, t } = useLingui();
  const [open, setOpen] = useState(false);
  const [priceCents, setPriceCents] = useState("");
  const price = centsToUnitPrice(priceCents);
  const { vars, issue } = assessOutcomeCloseLimitDraft(market, outcomeSide, availableSize, price);
  const action = useOutcomeCloseRowLimitAction({ vars });
  // 平仓结果是内核回执（ADR-0187），壳只呈现。
  const presenter = useOutcomeCloseReceiptPresenter("limit", action.submissionPhase);
  // 空价（用户还没输入）不提示——避免打开瞬间就报错。
  const errorMessage =
    priceCents !== "" && issue !== null ? i18n._(ISSUE_MESSAGES[issue]) : undefined;

  function handleOpenChange(next: boolean): void {
    setOpen(next);
    if (!next) setPriceCents("");
  }
  // 回执处置（关窗 / 留窗 / verify 锁）与门挡下提示归写确认面生命周期（ADR-0204）。
  const surface = useWriteSurfaceLifecycle({
    phase: action.submissionPhase,
    close: () => {
      handleOpenChange(false);
    },
    unresolved: action.unresolved,
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) handleOpenChange(true);
        else surface.dismiss();
      }}
    >
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="small"
          className="text-label h-6 shrink-0 px-2 font-normal"
          data-testid="outcome-position-limit-close-trigger"
        >
          <Trans context="order-type">Limit</Trans>
        </Button>
      </DialogTrigger>
      <DialogContent data-testid="outcome-close-limit-dialog">
        <DialogHeader>
          <DialogTitle>
            <Trans>Limit Close</Trans>
          </DialogTitle>
        </DialogHeader>
        <p className="text-muted-foreground text-body-lg">
          <Trans>
            Sell {market.formatSizeForDisplay(availableSize)} {sideLabel} of {marketLabel} at your
            limit price.
          </Trans>
        </p>
        <div className="flex flex-col gap-1.5">
          <InputGroup className="h-10">
            <OutcomeNumberInput
              data-testid="outcome-close-limit-price"
              aria-label={t`Limit price`}
              aria-invalid={errorMessage !== undefined || undefined}
              placeholder="0"
              value={priceCents}
              className="text-title tabular-nums"
              onValueChange={setPriceCents}
            />
            <InputGroupAddon align="inline-end">
              <InputGroupText className="text-label">{"¢"}</InputGroupText>
            </InputGroupAddon>
          </InputGroup>
          {errorMessage !== undefined && (
            <p className="text-destructive text-label" data-testid="outcome-close-limit-error">
              {errorMessage}
            </p>
          )}
        </div>
        <WriteSurfaceNotice
          state={surface.state}
          testIdPrefix="outcome-close-limit"
          onVerified={surface.markVerified}
          onClose={surface.dismiss}
        />
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={surface.dismiss}>
            <Trans>Cancel</Trans>
          </Button>
          <Button
            type="button"
            variant="primary"
            data-testid="outcome-close-limit-confirm"
            disabled={action.disabled || surface.isLocked}
            loading={action.isPending}
            onClick={() => {
              void surface.run(action, { present: presenter.present });
            }}
          >
            <Trans context="order-type">Limit</Trans>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
