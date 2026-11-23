import { useEffect, useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import {
  useRefreshStakingOverview,
  type Delegation,
  type StakingBalances,
  type TokenDelegateIntent,
  type Validator,
} from "@sigla/staking";
import {
  stakingAmountInputOf,
  stakingDelegationOf,
  stakingValidatorOptionViews,
} from "@sigla/staking/shell";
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

import { UnconfirmedWriteNotice } from "@/platform/wallet/UnconfirmedWriteNotice";

import { useNow } from "../useNow";
import { StakingAmountField } from "./StakingAmountField";
import { StakingBalanceRows } from "./StakingBalanceRows";
import { ValidatorCombobox } from "./ValidatorCombobox";

interface StakeDialogProps {
  readonly open: boolean;
  /** true = 解委托(unstake);false = 委托(stake)。官方是同一个弹窗按此翻转。 */
  readonly unstaking: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly validators: readonly Validator[];
  readonly delegations: readonly Delegation[];
  readonly balances: StakingBalances;
  /** 从验证人表行点进来时预选的 validator。 */
  readonly preselectedValidator: string | null;
  readonly isPending: boolean;
  /** 上一次提交「结果未确认」：HL 可能已受理，关闭重开之前不得再发。 */
  readonly unconfirmed: boolean;
  readonly locale: string;
  readonly onSubmit: (intent: TokenDelegateIntent) => Promise<void>;
}

/**
 * 委托 / 解委托弹窗(`tokenDelegate`)。
 *
 * 两处只在 unstake 态成立的官方规则：
 *  1. 可用额是**该 validator 的委托量**,不是账户里的 undelegated;
 *  2. 该笔委托的 **1 天锁定**未到期时,提交按钮 disable 并给出可解锁时间。
 */
export function StakeDialog({
  open,
  unstaking,
  onOpenChange,
  validators,
  delegations,
  balances,
  preselectedValidator,
  isPending,
  unconfirmed,
  locale,
  onSubmit,
}: StakeDialogProps): React.ReactElement {
  const { t } = useLingui();
  const now = useNow();
  const isCompact = useIsCompactViewport();
  const refreshStakingOverview = useRefreshStakingOverview();
  const [validator, setValidator] = useState<string | null>(preselectedValidator);
  const [amount, setAmount] = useState("");
  const [attempted, setAttempted] = useState(false);

  // 弹窗 mount 时强制拉一次最新委托：overview 查询 staleTime=0 但不自带轮询，
  // 弹窗开着期间链上变化（如另一端追加委托）不会自动反映到下拉/可解委托额，
  // 只在首次打开时与外部数据源同步一次（SIGLA-1373）。
  useEffect(() => {
    void refreshStakingOverview();
  }, [refreshStakingOverview]);

  const options = stakingValidatorOptionViews(validators, delegations, unstaking, locale);
  const { delegation, isLocked } = stakingDelegationOf({
    validators,
    delegations,
    validator,
    unstaking,
    nowMs: now,
  });

  const available = unstaking ? (delegation?.amountHype ?? "0") : balances.availableToStakeHype;
  const amountInput = stakingAmountInputOf(amount, available);
  const { maximum } = amountInput;
  const issue = amountInput.issue ?? undefined;
  const shownIssue = attempted ? issue : undefined;
  const blocked = isPending || unconfirmed || validator === null || isLocked || issue !== undefined;

  const reset = () => {
    setAmount("");
    setAttempted(false);
  };

  const confirm = async () => {
    setAttempted(true);
    if (blocked || issue !== undefined || validator === null) return;
    // 不在这里 reset：提交成功与否由页面判定，失败时弹窗要原样留住用户填的量。
    await onSubmit({
      validator: validator as TokenDelegateIntent["validator"],
      hype: amount,
      isUndelegate: unstaking,
    });
  };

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
        <Title>{unstaking ? <Trans>Unstake</Trans> : <Trans>Stake</Trans>}</Title>
        <Description className="sr-only">
          {unstaking ? (
            <Trans>Choose a validator and amount to undelegate.</Trans>
          ) : (
            <Trans>Choose a validator and amount to delegate.</Trans>
          )}
        </Description>
      </Header>

      <ValidatorCombobox
        options={options}
        value={validator}
        disabled={isPending}
        onChange={(address) => {
          setValidator(address);
          reset();
        }}
      />

      <StakingAmountField
        id="staking-delegate-amount"
        value={amount}
        onChange={(next) => {
          setAmount(next);
          setAttempted(false);
        }}
        onMax={() => setAmount(amountInput.maxInput)}
        maxDecimals={amountInput.decimals}
        issue={shownIssue}
        disabled={isPending}
        placeholder={t`Amount`}
        maxLabel={t`MAX`}
        onBlur={() => setAttempted(true)}
      />

      {unstaking ? (
        <StakingBalanceRows
          validatorAddress={validator ?? undefined}
          availableToUnstakeHype={maximum.toFixed()}
          {...balances}
        />
      ) : (
        <StakingBalanceRows
          hideAvailableToTransfer
          hidePendingWithdrawals
          validatorAddress={validator ?? undefined}
          {...balances}
        />
      )}

      {!unstaking && (
        <p className="text-muted-foreground text-label">
          <Trans>The staking lockup period is 1 day.</Trans>
        </p>
      )}
      {isLocked && delegation !== undefined && (
        <p className="text-muted-foreground text-label" data-testid="staking-lockup-notice">
          <Trans>
            Unstaking is disabled for a lockup period after each staking. You can unstake after{" "}
            {new Date(delegation.lockedUntilMs).toLocaleString(locale)}.
          </Trans>
        </p>
      )}

      {unconfirmed && <UnconfirmedWriteNotice />}

      <Footer>
        <Button
          type="button"
          className="w-full"
          loading={isPending}
          disabled={blocked}
          data-testid="staking-delegate-submit"
          onClick={() => void confirm()}
        >
          {unstaking ? <Trans>Unstake</Trans> : <Trans>Stake</Trans>}
        </Button>
      </Footer>
    </>
  );

  const handleOpenChange = (next: boolean): void => {
    if (isPending) return;
    if (!next) reset();
    onOpenChange(next);
  };

  if (isCompact) {
    return (
      <Drawer open={open} onOpenChange={handleOpenChange} dismissible={!isPending}>
        <DrawerContent
          className="gap-3 overflow-y-auto px-4 pb-[calc(env(safe-area-inset-bottom)+16px)]"
          data-testid="staking-stake-dialog"
        >
          {body}
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent data-testid="staking-stake-dialog">{body}</DialogContent>
    </Dialog>
  );
}
