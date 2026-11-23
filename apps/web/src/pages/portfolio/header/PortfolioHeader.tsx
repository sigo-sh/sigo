import { useState, type ReactNode } from "react";
import { Trans } from "@lingui/react/macro";
import {
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpToLine,
  ExternalLink,
  Lock,
  RefreshCw,
  Wallet,
} from "lucide-react";

import { FlatButton } from "@sigla/uikit/ui/flat";

import { AccountTypeDialog, CoreEvmTransferDialog, useMaskBalances } from "@/account";

import { UnavailableAction } from "../UnavailableAction";
import type {
  PortfolioAccountActions,
  PortfolioEvmTransferBlock,
  PortfolioStakeBlock,
} from "./portfolioAccountActions";
import { PortfolioStakeDialog } from "./PortfolioStakeDialog";
import { StablecoinSwapDialog } from "./StablecoinSwapDialog";

/** 稿头部按钮字 12 / 400（与 FlatButton 同档）；不可用态包装件内也是 uikit Button，这里补同一组字类。 */
const FLAT_ACTION_TEXT = "text-label leading-4 font-normal";

/** 未注入账户动作（无账户数据）时三颗签名动作的兜底：同「未连接钱包」口径置灰。 */
const PENDING_ACTIONS: PortfolioAccountActions = {
  stake: { status: "unavailable", reason: "connectRequired" },
  linkStaking: { status: "unavailable", reason: "connectRequired" },
  evmTransfer: { status: "unavailable", reason: "connectRequired" },
};

function stakeBlockReason(reason: PortfolioStakeBlock): ReactNode {
  switch (reason) {
    case "connectRequired":
      return <Trans>Connect a wallet to stake HYPE.</Trans>;
    case "masterRequired":
      return <Trans>Staking is only available from your master account.</Trans>;
  }
}

function evmTransferBlockReason(reason: PortfolioEvmTransferBlock): ReactNode {
  switch (reason) {
    case "transfersDisabled":
      return <Trans>HyperEVM transfers are currently unavailable.</Trans>;
    case "connectRequired":
      return <Trans>Connect a wallet to transfer between HyperEVM and Core.</Trans>;
    case "masterRequired":
      return <Trans>HyperEVM transfers are only available from your master account.</Trans>;
    case "metadataUnavailable":
      return <Trans>Transfer metadata is unavailable</Trans>;
    case "gasBalanceUnavailable":
      // 三态后只在真读不到时出现（元数据缺 gas token / 读取失败且无快照）；没持有 HYPE 已归 ready + 0
      return <Trans>HyperEVM HYPE gas balance is unavailable</Trans>;
  }
}

function HeaderAction({
  children,
  icon,
  onClick,
}: {
  readonly children: ReactNode;
  readonly icon: ReactNode;
  readonly onClick: () => void;
}) {
  return (
    <FlatButton type="button" variant="secondary" leftIcon={icon} onClick={onClick}>
      {children}
    </FlatButton>
  );
}

function HeaderUnavailableAction({
  children,
  icon,
  reason,
}: {
  readonly children: ReactNode;
  readonly icon: ReactNode;
  readonly reason: ReactNode;
}) {
  return (
    <UnavailableAction
      className={FLAT_ACTION_TEXT}
      type="button"
      variant="secondary"
      leftIcon={icon}
      reason={reason}
    >
      {children}
    </UnavailableAction>
  );
}

// 动作簇顺序与文案照稿 web-portfolio：Stake / Swap / Perps · Spot / EVM · Core / Account type / Withdraw / Deposit；
// Perps · Spot 仅 Manual 账户出现（显隐判据见 `isPerpsSpotTransferVisible`，由调用方决定是否传 `onInternalTransfer`）。
// Send 随稿收进余额行（Balances 表的行内 Send），顶栏不再有。Deposit 是唯一 primary，其余 secondary。
export function PortfolioHeader({
  onDeposit,
  onWithdraw,
  onInternalTransfer,
  actions = PENDING_ACTIONS,
}: {
  readonly onDeposit: () => void;
  readonly onWithdraw: () => void;
  /** 传了才渲染 Perps · Spot（打开共享的内部划转弹窗）。 */
  readonly onInternalTransfer?: (() => void) | undefined;
  readonly actions?: PortfolioAccountActions | undefined;
}) {
  const [openDialog, setOpenDialog] = useState<"stake" | "swap" | "evmTransfer" | null>(null);
  const closeDialog = (open: boolean): void => {
    if (!open) setOpenDialog(null);
  };
  const { stake, evmTransfer } = actions;
  const maskBalances = useMaskBalances();

  return (
    <>
      <div className="flex flex-wrap items-center gap-2" data-testid="portfolio-header-actions">
        {stake.status === "ready" ? (
          <HeaderAction icon={<Lock />} onClick={() => setOpenDialog("stake")}>
            <Trans>Stake</Trans>
          </HeaderAction>
        ) : (
          <HeaderUnavailableAction icon={<Lock />} reason={stakeBlockReason(stake.reason)}>
            <Trans>Stake</Trans>
          </HeaderUnavailableAction>
        )}
        {/* 同 HL 恒可点：未连接 / 待授权由弹窗内 Swap 写动作的门处理。 */}
        <HeaderAction
          icon={<RefreshCw className="size-3.5" />}
          onClick={() => setOpenDialog("swap")}
        >
          <Trans>Swap</Trans>
        </HeaderAction>
        {onInternalTransfer === undefined ? null : (
          <HeaderAction icon={<ArrowLeftRight />} onClick={onInternalTransfer}>
            <Trans>Perps · Spot</Trans>
          </HeaderAction>
        )}
        {evmTransfer.status === "ready" ? (
          <HeaderAction icon={<ExternalLink />} onClick={() => setOpenDialog("evmTransfer")}>
            <Trans>EVM · Core</Trans>
          </HeaderAction>
        ) : evmTransfer.status === "loading" ? (
          <FlatButton type="button" variant="secondary" leftIcon={<ExternalLink />} disabled>
            <Trans>EVM · Core</Trans>
          </FlatButton>
        ) : (
          <HeaderUnavailableAction
            icon={<ExternalLink />}
            reason={evmTransferBlockReason(evmTransfer.reason)}
          >
            <Trans>EVM · Core</Trans>
          </HeaderUnavailableAction>
        )}
        <AccountTypeDialog
          renderTrigger={({ onOpen, disabled }) =>
            disabled ? (
              <HeaderUnavailableAction
                icon={<Wallet />}
                reason={<Trans>Connect a wallet to manage your account type.</Trans>}
              >
                <Trans>Account type</Trans>
              </HeaderUnavailableAction>
            ) : (
              <HeaderAction icon={<Wallet />} onClick={onOpen}>
                <Trans>Account type</Trans>
              </HeaderAction>
            )
          }
        />
        <HeaderAction icon={<ArrowUpToLine />} onClick={onWithdraw}>
          <Trans>Withdraw</Trans>
        </HeaderAction>
        <FlatButton
          type="button"
          variant="primary"
          leftIcon={<ArrowDownToLine />}
          onClick={onDeposit}
        >
          <Trans>Deposit</Trans>
        </FlatButton>
      </div>

      {openDialog === "stake" && stake.status === "ready" ? (
        <PortfolioStakeDialog open onOpenChange={closeDialog} />
      ) : null}
      {openDialog === "swap" ? <StablecoinSwapDialog open onOpenChange={closeDialog} /> : null}
      {openDialog === "evmTransfer" && evmTransfer.status === "ready" ? (
        <CoreEvmTransferDialog
          open
          {...evmTransfer.dialogProps()}
          maskBalances={maskBalances}
          onOpenChange={closeDialog}
        />
      ) : null}
    </>
  );
}
