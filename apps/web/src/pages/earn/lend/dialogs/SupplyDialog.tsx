import { useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import type {
  LendingActionFactory,
  SubmitLendingSupplyInput,
  SupplyDialogGroup,
} from "@sigla/lending";
import { lendingSupplyFormOf } from "@sigla/lending/shell";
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
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@sigla/uikit/ui/select";

import { LendingActionFeedback, useLendingDialogSubmit, useMaskBalances } from "@/account";
import { useAmountAdmissionGate } from "@/pages/numericAdmissionGate";

interface SupplyDialogProps {
  readonly open: boolean;
  readonly selection: {
    /** Quote 组（Supply to Earn）在前、Collateral 组（Supply to Borrow）在后，由 Earn Tables 投影给出。 */
    readonly groups: ReadonlyArray<SupplyDialogGroup>;
    readonly selectedToken: number;
  };
  readonly capability: {
    readonly actions: LendingActionFactory<SubmitLendingSupplyInput>;
    readonly isCurrentSession: () => boolean;
  };
  readonly onSelectToken: (token: number) => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSuccess: (ticker: string) => void;
}

/** Reserve Role → 官方弹窗标题 / 下拉分组名（`supply.operation` / `supply.to.borrow.operation`）。 */
function SupplyRoleTitle({ role }: { readonly role: SupplyDialogGroup["role"] }) {
  return role === "collateral" ? <Trans>Supply to Borrow</Trans> : <Trans>Supply to Earn</Trans>;
}

export function SupplyDialog({
  open,
  selection: { groups, selectedToken },
  capability: { actions, isCurrentSession },
  onSelectToken,
  onOpenChange,
  onSuccess,
}: SupplyDialogProps) {
  const { t } = useLingui();
  const maskBalances = useMaskBalances();
  const isCompact = useIsCompactViewport();
  const [amount, setAmount] = useState("");
  const [intentKind, setIntentKind] = useState<"exact" | "full">("exact");
  // MAX = 该 token 最新 Spot available（每次 render 由投影重算，Confirm 消费的总是最新值）。
  const form = lendingSupplyFormOf(groups, selectedToken, { amount, kind: intentKind });
  const target = form?.target;
  // 精度轴闸必须先于「target 未就绪即早退」无条件挂钩（Rules of Hooks）；target 未就绪时闸不影响任何渲染。
  const { guardChange, announcement } = useAmountAdmissionGate(
    target?.weiDecimals ?? 0,
    t`Invalid value`,
  );
  const submit = useLendingDialogSubmit({
    operation: "supply",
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

  const resetAmount = (): void => {
    setAmount("");
    setIntentKind("exact");
    actions.reset();
  };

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
        <Title data-testid="supply-dialog-title">
          <SupplyRoleTitle role={target.role} />
        </Title>
      </Header>

      <FieldGroup className="gap-2">
        <Field>
          <FieldLabel htmlFor="supply-asset">
            <Trans>Supply</Trans>
          </FieldLabel>
          <Select
            value={String(target.token)}
            onValueChange={(value) => {
              const selected = form.groups
                .flatMap((group) => group.options)
                .find((option) => String(option.token) === value);
              if (selected === undefined) return;
              resetAmount();
              onSelectToken(selected.token);
            }}
          >
            <SelectTrigger
              id="supply-asset"
              aria-label={t({ message: "Supply asset" })}
              disabled={actions.isPending}
              className="w-full"
            >
              <SelectValue>{target.asset}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {form.groups.map((group) => (
                <SelectGroup key={group.role} data-testid={`supply-group-${group.role}`}>
                  <SelectLabel>
                    <SupplyRoleTitle role={group.role} />
                  </SelectLabel>
                  {group.options.map((option) => (
                    <SelectItem key={option.token} value={String(option.token)}>
                      <span className="flex w-full items-center justify-between gap-4">
                        <span>{option.asset}</span>
                        <span className="text-muted-foreground tabular-nums">
                          {maskBalance(option.spotAvailableText, maskBalances)}
                        </span>
                      </span>
                    </SelectItem>
                  ))}
                </SelectGroup>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <InputGroup>
            <InputGroupInput
              id="supply-amount"
              aria-label={t({ message: "Amount" })}
              placeholder={t({ message: "Amount" })}
              inputMode="decimal"
              autoComplete="off"
              value={amount}
              disabled={actions.isPending}
              onChange={(event) => {
                guardChange(amount, event.target.value, (next) => {
                  setAmount(next);
                  setIntentKind("exact");
                  actions.reset();
                });
              }}
            />
            <InputGroupAddon align="inline-end">
              <InputGroupButton
                data-testid="supply-max"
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
      </FieldGroup>

      <LendingActionFeedback actions={actions} />

      <Footer>
        <Button
          type="button"
          data-testid="supply-confirm"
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
          data-testid="supply-dialog"
        >
          {body}
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent data-testid="supply-dialog">{body}</DialogContent>
    </Dialog>
  );
}
