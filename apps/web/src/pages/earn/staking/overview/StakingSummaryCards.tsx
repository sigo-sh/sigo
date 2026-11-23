import { Trans, useLingui } from "@lingui/react/macro";

import type { StakingBalances } from "@sigla/staking";
import { maskBalance } from "@sigla/trade-settings";

import { useMaskBalances } from "@/account";

import { StakingReadFeedback, type StakingReadState } from "../StakingReadFeedback";
import { NO_VALUE } from "../stakingTableView";
import { StakingBalanceRows } from "./StakingBalanceRows";

interface StakingSummaryCardsProps {
  readonly balances: StakingBalances;
  /** 全网质押总量(Σ validator stake,HL 无此 endpoint,由内核客户端自算)的整数展示;未到 = undefined。 */
  readonly networkStakeText: string | undefined;
  /** 用户已委托量的整数展示(不带单位)。 */
  readonly yourStakeText: string | undefined;
  readonly isAccountKnown: boolean;
  readonly isSpotAvailableKnown: boolean;
  readonly accountState: StakingReadState;
  readonly onTwoLines: boolean;
}

function StatCard({ label, value }: { label: React.ReactNode; value: string }): React.ReactElement {
  return (
    <div className="bg-card rounded-container p-3">
      <div className="text-muted-foreground text-body">{label}</div>
      <div className="text-foreground text-display-sm mt-3 font-mono tabular-nums">{value}</div>
    </div>
  );
}

/**
 * 头部三卡:左列 Total Staked / Your Stake,右卡 Staking Balance 四行。
 * 两个数字都是 **floor**(官方 `Math.floor`),与验证人表 Your Stake 列的 round 刻意不同(ADR-0107 D3)。
 */
export function StakingSummaryCards({
  networkStakeText,
  yourStakeText,
  isAccountKnown,
  isSpotAvailableKnown,
  accountState,
  onTwoLines,
  balances,
}: StakingSummaryCardsProps): React.ReactElement {
  const { t } = useLingui();
  const maskBalances = useMaskBalances();
  return (
    <div className="grid gap-2 lg:grid-cols-[1fr_3fr]">
      <div className="flex flex-col gap-2">
        <StatCard label={<Trans>Total Staked</Trans>} value={networkStakeText ?? NO_VALUE} />
        <StatCard
          label={<Trans>Your Stake</Trans>}
          value={
            isAccountKnown && yourStakeText !== undefined
              ? maskBalance(yourStakeText, maskBalances)
              : NO_VALUE
          }
        />
      </div>
      <div className="bg-card rounded-container p-3">
        <div className="text-muted-foreground text-body">
          <Trans>Staking Balance</Trans>
        </div>
        <StakingBalanceRows
          className="mt-3"
          onTwoLines={onTwoLines}
          availability={{ isAccountKnown, isSpotAvailableKnown }}
          {...balances}
        />
        {accountState.isError && (
          <StakingReadFeedback
            state={accountState}
            loadingMessage=""
            errorMessage={t`Staking account data is unavailable.`}
          />
        )}
      </div>
    </div>
  );
}
