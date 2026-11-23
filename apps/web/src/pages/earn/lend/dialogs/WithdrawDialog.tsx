import { useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import type {
  LendingActionFactory,
  SubmitLendingWithdrawInput,
  WithdrawDialogOption,
} from "@sigla/lending";
import { lendingWithdrawFormOf } from "@sigla/lending/shell";
import { maskBalance } from "@sigla/trade-settings";
import { useIsCompactViewport } from "@sigla/uikit/hooks/use-is-compact-viewport";
import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";
import {
  Drawer,
  DrawerContent,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "@sigla/uikit/ui/drawer";
import { Field, FieldGroup, FieldLabel } from "@sigla/uikit/ui/field";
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
import { Tooltip } from "@sigla/uikit/ui/tooltip";

import { LendingActionFeedback, useLendingDialogSubmit, useMaskBalances } from "@/account";
import { useAmountAdmissionGate } from "@/pages/numericAdmissionGate";

interface WithdrawDialogProps {
  readonly open: boolean;
  readonly selection: {
    /** 全部 reserve（协议顺序），由 Earn Tables 投影给出。 */
    readonly options: ReadonlyArray<WithdrawDialogOption>;
    readonly selectedToken: number;
  };
  readonly capability: {
    readonly actions: LendingActionFactory<SubmitLendingWithdrawInput>;
    readonly isCurrentSession: () => boolean;
  };
  readonly onSelectToken: (token: number) => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSuccess: (ticker: string) => void;
}

export function WithdrawDialog({
  open,
  selection: { options, selectedToken },
  capability: { actions, isCurrentSession },
  onSelectToken,
  onOpenChange,
  onSuccess,
}: WithdrawDialogProps) {
  const { t } = useLingui();
  const maskBalances = useMaskBalances();
  const isCompact = useIsCompactViewport();
  const [amount, setAmount] = useState("");
  const [intentKind, setIntentKind] = useState<"partial" | "full">("partial");
  // MAX = Available To Withdraw：Collateral 被借款锁住的部分不可取（官方 bundle `Se`）。
  const form = lendingWithdrawFormOf(options, selectedToken, { amount, kind: intentKind });
  const target = form?.target;
  // 精度轴闸必须先于「target 未就绪即早退」无条件挂钩（Rules of Hooks）；target 未就绪时闸不影响任何渲染。
  const { guardChange, announcement } = useAmountAdmissionGate(
    target?.weiDecimals ?? 0,
    t`Invalid value`,
  );
  const submit = useLendingDialogSubmit({
    operation: "withdraw",
    asset: target?.asset,
    isPending: actions.isPending,
    isCurrentSession,
    onSuccess,
  });
  if (form === undefined || target === undefined) return null;

  const { validation, maxInputValue } = form;
  // 官方：金额 > MAX ⇒ 按钮 "Insufficient Funds" 置灰，不另显示错误行（ADR-0165 §6 只保留底层校验）。
  const insufficient = form.insufficient;
  const submitAction = actions({ command: form.command });

  const maxValue = form.maxText;

  const Header = isCompact ? DrawerHeader : DialogHeader;
  const Title = isCompact ? DrawerTitle : DialogTitle;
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
          <Trans>Withdraw</Trans>
        </Title>
      </Header>

      <FieldGroup className="gap-2">
        <Field>
          <FieldLabel htmlFor="withdraw-asset">
            <Trans>Withdraw</Trans>
          </FieldLabel>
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
              id="withdraw-asset"
              aria-label={t({ message: "Withdraw asset" })}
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
              id="withdraw-amount"
              aria-label={t({ message: "Amount" })}
              placeholder={t({ message: "Amount" })}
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
                data-testid="withdraw-max"
                disabled={maxInputValue === undefined || actions.isPending}
                onClick={() => {
                  if (maxInputValue === undefined) return;
                  setAmount(maxInputValue);
                  setIntentKind("full");
                  actions.reset();
                }}
              >
                <Trans>MAX: {maskBalance(maxValue, maskBalances)}</Trans>
              </InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
          {/* 精度轴静默拒绝的唯一反馈通道（ADR-0140 决策 3）：零布局高度，仅读屏可感知。 */}
          <span role="status" aria-live="polite" className="sr-only">
            {announcement}
          </span>
        </Field>
        <dl className="text-body flex flex-col gap-1">
          <div className="flex items-center justify-between gap-3">
            <dt className="text-muted-foreground">
              <Trans>Total Supplied</Trans>
            </dt>
            <dd data-testid="withdraw-total-supplied" className="tabular-nums">
              {maskBalance(form.totalSuppliedText, maskBalances)}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-muted-foreground">
              {target.role === "collateral" ? (
                <Tooltip
                  content={<Trans>Repay borrows to withdraw collateral.</Trans>}
                  delayDuration={0}
                >
                  <span className="cursor-help underline decoration-dotted underline-offset-2">
                    <Trans>Available to Withdraw</Trans>
                  </span>
                </Tooltip>
              ) : (
                <Trans>Available to Withdraw</Trans>
              )}
            </dt>
            <dd data-testid="withdraw-available" className="tabular-nums">
              {maskBalance(maxValue, maskBalances)}
            </dd>
          </div>
        </dl>
      </FieldGroup>

      <LendingActionFeedback actions={actions} />

      <Footer>
        <Button
          type="button"
          data-testid="withdraw-confirm"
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
          data-testid="withdraw-dialog"
        >
          {body}
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent data-testid="withdraw-dialog">{body}</DialogContent>
    </Dialog>
  );
}
