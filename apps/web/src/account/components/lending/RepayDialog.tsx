import { useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import type {
  LendingActionFactory,
  RepayDialogOption,
  SubmitLendingRepayInput,
} from "@sigla/lending";
import { lendingRepayFormOf } from "@sigla/lending/shell";
import { useIsCompactViewport } from "@sigla/uikit/hooks/use-is-compact-viewport";
import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "@sigla/uikit/ui/drawer";
import { Field, FieldGroup } from "@sigla/uikit/ui/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@sigla/uikit/ui/input-group";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@sigla/uikit/ui/select";

import { useAmountAdmissionGate } from "@/pages/numericAdmissionGate";

import { LendingActionFeedback } from "./LendingActionFeedback";
import { useLendingDialogSubmit } from "./useLendingDialogSubmit";

interface RepayDialogProps {
  readonly open: boolean;
  readonly selection: {
    /** 有借款的 token（Earn Tables `dialogs.repay`，或 Trade 页单行 `projectRepayDialogOption`）。 */
    readonly options: ReadonlyArray<RepayDialogOption>;
    readonly selectedToken: number;
  };
  readonly capability: {
    readonly actions: LendingActionFactory<SubmitLendingRepayInput>;
    readonly isCurrentSession: () => boolean;
  };
  readonly onSelectToken: (token: number) => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSuccess: (ticker: string) => void;
}

/**
 * 非 Portfolio Margin 的 `borrowLend` Repay 弹窗（官方 `BorrowLendPage`）：Earn 页与 Trade 页 spot 行共用，
 * MAX / 校验 / payload 走同一 Repay Amount Model。
 */
export function RepayDialog({
  open,
  selection: { options, selectedToken },
  capability: { actions, isCurrentSession },
  onSelectToken,
  onOpenChange,
  onSuccess,
}: RepayDialogProps) {
  const { t } = useLingui();
  const isCompact = useIsCompactViewport();
  const [amount, setAmount] = useState("");
  const [intentKind, setIntentKind] = useState<"partial" | "max">("partial");
  // MAX = min(borrowed + 10^-wei, Spot available)（官方 bundle）；Spot 覆盖全债时提交 null 精确还清。
  const form = lendingRepayFormOf(options, selectedToken, { amount, kind: intentKind });
  const target = form?.target;
  // 精度轴闸必须先于「target 未就绪即早退」无条件挂钩（Rules of Hooks）。
  const { guardChange, announcement } = useAmountAdmissionGate(
    target?.weiDecimals ?? 0,
    t`Invalid value`,
  );
  const submit = useLendingDialogSubmit({
    operation: "repay",
    asset: target?.asset,
    isPending: actions.isPending,
    isCurrentSession,
    onSuccess,
  });
  if (form === undefined || target === undefined) return null;

  const { validation, maxInputValue } = form;
  const insufficient = form.insufficient;
  const submitAction = actions({ command: form.command });

  const maxValue = form.maxText;

  const Header = isCompact ? DrawerHeader : DialogHeader;
  const Title = isCompact ? DrawerTitle : DialogTitle;
  const Description = isCompact ? DrawerDescription : DialogDescription;
  const Footer = isCompact ? DrawerFooter : DialogFooter;

  const body = (
    <>
      <Header
        className={
          isCompact
            ? "px-0 pt-0 group-data-[vaul-drawer-direction=bottom]/drawer-content:text-left"
            : undefined
        }
      >
        <Title>
          <Trans>Repay</Trans>
        </Title>
        <Description>
          <Trans>Repay borrows from your {target.asset} available balance.</Trans>
        </Description>
      </Header>

      <FieldGroup className="gap-2">
        <Field>
          <Select
            value={String(target.token)}
            onValueChange={(value) => {
              const selected = options.find((option) => String(option.token) === value);
              if (selected === undefined) return;
              setAmount("");
              setIntentKind("partial");
              actions.reset();
              onSelectToken(selected.token);
            }}
          >
            <SelectTrigger
              aria-label={t({ message: "Repay asset" })}
              disabled={actions.isPending}
              className="w-full"
            >
              <SelectValue>{target.asset}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {options.map((option) => (
                  <SelectItem key={option.token} value={String(option.token)}>
                    {option.asset}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <InputGroup>
            <InputGroupInput
              id="repay-amount"
              data-testid="repay-amount"
              aria-label={t({ message: "Amount to Repay" })}
              placeholder={t({ message: "Amount to Repay" })}
              inputMode="decimal"
              autoComplete="off"
              value={amount}
              disabled={actions.isPending}
              onChange={(event) => {
                guardChange(amount, event.target.value, (next) => {
                  setAmount(next);
                  setIntentKind("partial");
                  actions.reset();
                });
              }}
            />
            <InputGroupAddon align="inline-end">
              <InputGroupButton
                data-testid="repay-max"
                disabled={maxInputValue === undefined || actions.isPending}
                onClick={() => {
                  if (maxInputValue === undefined) return;
                  setAmount(maxInputValue);
                  setIntentKind("max");
                  actions.reset();
                }}
              >
                <Trans>MAX: {maxValue}</Trans>
              </InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
          {/* 精度轴静默拒绝的唯一反馈通道（ADR-0140 决策 3）：零布局高度，仅读屏可感知。 */}
          <span role="status" aria-live="polite" className="sr-only">
            {announcement}
          </span>
        </Field>
        <dl className="text-body-lg flex flex-col gap-1">
          <div className="flex items-center justify-between gap-3">
            <dt className="text-muted-foreground">
              <Trans>Total Borrowed</Trans>
            </dt>
            <dd data-testid="repay-total-borrowed" className="tabular-nums">
              {form.totalBorrowedText}
            </dd>
          </div>
        </dl>
      </FieldGroup>

      <LendingActionFeedback actions={actions} />

      <Footer>
        <Button
          type="button"
          data-testid="repay-confirm"
          className="w-full"
          loading={actions.isPending}
          disabled={submitAction.disabled || !validation.valid}
          onClick={() => submit(submitAction)}
        >
          {insufficient ? <Trans>Insufficient Funds</Trans> : <Trans>Confirm</Trans>}
        </Button>
      </Footer>
    </>
  );

  const handleOpenChange = (nextOpen: boolean): void => {
    if (!actions.isPending) onOpenChange(nextOpen);
  };

  if (isCompact) {
    return (
      <Drawer open={open} onOpenChange={handleOpenChange} dismissible={!actions.isPending}>
        <DrawerContent
          className="gap-3 overflow-y-auto px-4 pb-[calc(env(safe-area-inset-bottom)+16px)]"
          data-testid="repay-dialog"
        >
          {body}
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent data-testid="repay-dialog">{body}</DialogContent>
    </Dialog>
  );
}
