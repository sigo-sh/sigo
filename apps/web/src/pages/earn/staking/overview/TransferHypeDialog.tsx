import { useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { ArrowLeftRight } from "lucide-react";

import type { StakingBalances, StakingTransferIntent } from "@sigla/staking";
import { stakingAmountInputOf } from "@sigla/staking/shell";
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

import { StakingAmountField } from "./StakingAmountField";
import { StakingBalanceRows } from "./StakingBalanceRows";

interface TransferHypeDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly balances: StakingBalances;
  readonly isPending: boolean;
  /** 上一次提交「结果未确认」：HL 可能已受理，关闭重开之前不得再发。 */
  readonly unconfirmed: boolean;
  readonly onSubmit: (intent: StakingTransferIntent) => Promise<void>;
}

/**
 * spot ↔ staking 余额互转(`cDeposit` / `cWithdraw`)。
 *
 * 方向 toggle 决定可用额来源:spot→staking 取 spot HYPE 可动用额;
 * staking→spot 取 `undelegated`(**已委托的不能直接提**,要先解委托)。
 * staking→spot 落地即进 **7 天队列**,文案照官方明写。
 *
 * 🔴 宿主必须**条件挂载**(关掉即卸载,同官方):方向 / 金额只活在本次打开里。常驻挂载时
 * 「上次翻到 staking→spot」会留到下次打开,那一侧的 Transfer 直接排进 7 天提取队列——
 * 受控关闭(提交成功后宿主 setState)不走 `onOpenChange`,靠关闭回调复位兜不住(SIGLA-1370)。
 */
export function TransferHypeDialog({
  open,
  onOpenChange,
  balances,
  isPending,
  unconfirmed,
  onSubmit,
}: TransferHypeDialogProps): React.ReactElement {
  const { t } = useLingui();
  const isCompact = useIsCompactViewport();
  const [toStaking, setToStaking] = useState(true);
  const [amount, setAmount] = useState("");
  const [attempted, setAttempted] = useState(false);

  const amountInput = stakingAmountInputOf(
    amount,
    toStaking ? balances.availableToTransferHype : balances.availableToStakeHype,
  );
  const issue = amountInput.issue ?? undefined;
  const shownIssue = attempted ? issue : undefined;

  const reset = () => {
    setAmount("");
    setAttempted(false);
  };

  const confirm = async () => {
    setAttempted(true);
    if (issue !== undefined || isPending || unconfirmed) return;
    // 不在这里 reset：提交成功与否由页面判定，失败时弹窗要原样留住用户填的金额与方向。
    await onSubmit({ hype: amount, toStaking });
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
        <Title>
          <Trans>Transfer HYPE</Trans>
        </Title>
        <Description>
          <Trans>Transfer HYPE between your staking and spot balances.</Trans>{" "}
          <Trans>Transfers from Staking Balance to Spot Balance are locked for 7 days.</Trans>
        </Description>
      </Header>

      <Button
        type="button"
        variant="secondary"
        className="w-full"
        disabled={isPending}
        data-testid="staking-transfer-direction"
        rightIcon={<ArrowLeftRight className="size-4" />}
        onClick={() => {
          setToStaking((current) => !current);
          reset();
        }}
      >
        {toStaking ? (
          <Trans>Spot Balance to Staking Balance</Trans>
        ) : (
          <Trans>Staking Balance to Spot Balance</Trans>
        )}
      </Button>

      <StakingAmountField
        id="staking-transfer-amount"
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

      <StakingBalanceRows hideTotalStaked {...balances} />

      {unconfirmed && <UnconfirmedWriteNotice />}

      <Footer>
        <Button
          type="button"
          className="w-full"
          loading={isPending}
          disabled={unconfirmed || issue !== undefined}
          data-testid="staking-transfer-submit"
          onClick={() => void confirm()}
        >
          <Trans>Transfer</Trans>
        </Button>
      </Footer>
    </>
  );

  const handleOpenChange = (next: boolean): void => {
    if (isPending) return;
    onOpenChange(next);
  };

  if (isCompact) {
    return (
      <Drawer open={open} onOpenChange={handleOpenChange} dismissible={!isPending}>
        <DrawerContent
          className="gap-3 overflow-y-auto px-4 pb-[calc(env(safe-area-inset-bottom)+16px)]"
          data-testid="staking-transfer-dialog"
        >
          {body}
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent data-testid="staking-transfer-dialog">{body}</DialogContent>
    </Dialog>
  );
}
