import { Trans } from "@lingui/react/macro";

import { withThousands } from "@sigla/shared-kernel";
import type { StakingBalanceRowKey, StakingBalances } from "@sigla/staking";
import { stakingBalanceRowsOf } from "@sigla/staking/shell";
import { maskBalance } from "@sigla/trade-settings";
import { cn } from "@sigla/uikit";
import { Tooltip, TooltipContent, TooltipTrigger } from "@sigla/uikit/ui/tooltip";

import { useMaskBalances } from "@/account";

import { NO_VALUE } from "../stakingTableView";

interface StakingBalanceRowsProps extends StakingBalances {
  readonly availability?: {
    readonly isAccountKnown: boolean;
    readonly isSpotAvailableKnown: boolean;
  };
  readonly hideAvailableToTransfer?: boolean;
  readonly hideTotalStaked?: boolean;
  readonly hidePendingWithdrawals?: boolean;
  /** Stake / Unstake 弹窗里额外顶一行 Validator Address。 */
  readonly validatorAddress?: string | undefined;
  /**
   * Unstake 弹窗专属行:选中 validator 后展示的可解委托量(十进制字符串,不含单位)。
   * 传了它就是 Unstake 态——四个标准余额行跟它天生互斥,直接整组隐藏(不另开 hide* 布尔,
   * 免得布尔开关堆成组合爆炸,见 react-doctor `no-many-boolean-props`)。
   * 未传 / validatorAddress 未选中时本行不渲染。
   */
  readonly availableToUnstakeHype?: string | undefined;
  readonly onTwoLines?: boolean;
  readonly className?: string;
}

const ROW_LABELS: Record<StakingBalanceRowKey, React.ReactNode> = {
  availableToTransfer: <Trans>Available to Transfer to Staking Balance</Trans>,
  availableToStake: <Trans>Available to Stake</Trans>,
  totalStaked: <Trans>Total Staked</Trans>,
  pendingWithdrawals: (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="cursor-help underline decoration-dotted underline-offset-2">
          <Trans>Pending Transfers to Spot Balance</Trans>
        </span>
      </TooltipTrigger>
      <TooltipContent>
        <Trans>Transfers out of Staking Balance are locked for 7 days.</Trans>
      </TooltipContent>
    </Tooltip>
  ),
};

function Row({
  label,
  value,
  onTwoLines,
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  onTwoLines?: boolean;
}): React.ReactElement {
  return (
    <>
      <div className="text-muted-foreground text-label">{label}</div>
      <div
        className={cn(
          "text-foreground text-label font-mono font-semibold tabular-nums",
          !onTwoLines && "text-right",
        )}
      >
        {value}
      </div>
    </>
  );
}

/**
 * Staking Balance 的四行 —— 页面右卡与两个写弹窗共用同一组件(官方也是同一个 `I` 组件)。
 * 行序与取值口径(8 位小数,ADR 0107-staking-standalone-surface-and-master-signed-writes D3)来自 `@sigla/staking/shell` 的 `stakingBalanceRowsOf`,
 * 这里只把行 key 映射成文案。
 */
export function StakingBalanceRows({
  availability = { isAccountKnown: true, isSpotAvailableKnown: true },
  hideAvailableToTransfer = false,
  hideTotalStaked = false,
  hidePendingWithdrawals = false,
  validatorAddress,
  availableToUnstakeHype,
  onTwoLines = false,
  className,
  ...balances
}: StakingBalanceRowsProps): React.ReactElement {
  const unstakeMode = availableToUnstakeHype !== undefined;
  const hide: StakingBalanceRowKey[] = [];
  if (unstakeMode) {
    hide.push("availableToTransfer", "availableToStake", "totalStaked", "pendingWithdrawals");
  } else {
    if (hideAvailableToTransfer) hide.push("availableToTransfer");
    if (hideTotalStaked) hide.push("totalStaked");
    if (hidePendingWithdrawals) hide.push("pendingWithdrawals");
  }
  const maskBalances = useMaskBalances();
  const rows = stakingBalanceRowsOf(balances, { hide });

  return (
    <div
      className={cn(
        "grid items-baseline gap-x-4 gap-y-2",
        onTwoLines ? "grid-cols-1" : "grid-cols-[1fr_auto]",
        className,
      )}
    >
      {validatorAddress !== undefined && (
        <Row
          onTwoLines={onTwoLines}
          label={<Trans>Validator Address</Trans>}
          value={<span className="break-all">{validatorAddress}</span>}
        />
      )}
      {validatorAddress !== undefined && availableToUnstakeHype !== undefined && (
        <Row
          onTwoLines={onTwoLines}
          label={<Trans>Available to Unstake</Trans>}
          value={maskBalance(`${withThousands(availableToUnstakeHype)} HYPE`, maskBalances)}
        />
      )}
      {rows.map((row) => (
        <Row
          key={row.key}
          onTwoLines={onTwoLines}
          label={ROW_LABELS[row.key]}
          value={
            !availability.isAccountKnown ||
            (row.key === "availableToTransfer" && !availability.isSpotAvailableKnown)
              ? NO_VALUE
              : maskBalance(row.value, maskBalances)
          }
        />
      ))}
    </div>
  );
}
