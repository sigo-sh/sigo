import { useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import type {
  BorrowDialogOption,
  LendingActionFactory,
  SubmitLendingBorrowInput,
} from "@sigla/lending";
import { lendingBorrowFormOf } from "@sigla/lending/shell";
import { maskBalance } from "@sigla/trade-settings";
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

import { LendingActionFeedback, useLendingDialogSubmit, useMaskBalances } from "@/account";
import { useAmountAdmissionGate } from "@/pages/numericAdmissionGate";

interface BorrowDialogProps {
  readonly open: boolean;
  readonly selection: {
    /** Borrow Table 的 Quote Reserve（协议顺序），由 Earn Tables 投影给出。 */
    readonly options: ReadonlyArray<BorrowDialogOption>;
    readonly selectedToken: number;
  };
  readonly capability: {
    readonly actions: LendingActionFactory<SubmitLendingBorrowInput>;
    readonly isCurrentSession: () => boolean;
  };
  readonly onSelectToken: (token: number) => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSuccess: (ticker: string) => void;
}

/** Borrow 弹窗（官方 `BorrowLendPage`）：资产 = Quote Reserve，MAX = Max Borrow，无信息行。 */
export function BorrowDialog({
  open,
  selection: { options, selectedToken },
  capability: { actions, isCurrentSession },
  onSelectToken,
  onOpenChange,
  onSuccess,
}: BorrowDialogProps) {
  const { t } = useLingui();
  const maskBalances = useMaskBalances();
  const isCompact = useIsCompactViewport();
  const [amount, setAmount] = useState("");
  // MAX = Max Borrow（Available To Borrow ÷ oraclePx）；点 MAX 只回填展示的量化额度，提交的永远是输入框里的显式额度
  // （不再发 null——HL 按执行时上限借满，实际成交额与界面所见可能不同，SIGLA-1398 包 I）。
  const form = lendingBorrowFormOf(options, selectedToken, { amount });
  const target = form?.target;
  // 精度轴闸必须先于「target 未就绪即早退」无条件挂钩（Rules of Hooks）；target 未就绪时闸不影响任何渲染。
  const { guardChange, announcement } = useAmountAdmissionGate(
    target?.weiDecimals ?? 0,
    t`Invalid value`,
  );
  const submit = useLendingDialogSubmit({
    operation: "borrow",
    asset: target?.asset,
    isPending: actions.isPending,
    isCurrentSession,
    onSuccess,
  });
  if (form === undefined || target === undefined) return null;

  const { validation, maxInputValue } = form;
  // 官方：金额 > MAX ⇒ 按钮 "Insufficient Funds" 置灰，不另显示错误行。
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
          <Trans>Borrow</Trans>
        </Title>
        <Description>
          <Trans>
            Borrow against your supplied collateral. To borrow, manually supply HYPE or BTC.
          </Trans>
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
              actions.reset();
              onSelectToken(selected.token);
            }}
          >
            <SelectTrigger
              aria-label={t({ message: "Borrow asset" })}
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
              id="borrow-amount"
              data-testid="borrow-amount"
              aria-label={t({ message: "Amount" })}
              placeholder={t({ message: "Amount" })}
              inputMode="decimal"
              autoComplete="off"
              value={amount}
              disabled={actions.isPending}
              onChange={(event) => {
                guardChange(amount, event.target.value, (next) => {
                  setAmount(next);
                  actions.reset();
                });
              }}
            />
            <InputGroupAddon align="inline-end">
              <InputGroupButton
                data-testid="borrow-max"
                disabled={maxInputValue === undefined || actions.isPending}
                onClick={() => {
                  if (maxInputValue === undefined) return;
                  setAmount(maxInputValue);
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
      </FieldGroup>

      <LendingActionFeedback actions={actions} />

      <Footer>
        <Button
          type="button"
          data-testid="borrow-confirm"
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
          data-testid="borrow-dialog"
        >
          {body}
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent data-testid="borrow-dialog">{body}</DialogContent>
    </Dialog>
  );
}
