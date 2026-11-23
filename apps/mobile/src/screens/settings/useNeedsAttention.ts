// Settings 根页「Needs attention」组的条件（SIGLA-2071）：只在有事要用户处理时出现，平时整组不渲染。
// 两条：钱包未备份（`useBackupOverview().status === "atRisk"`）· Bot 交易授权快到期（口径同 Bot › Trading 的
// `currentDelegation().expiringSoon`，即进入续签提醒窗口）。纯读，不写任何状态。
import type { MarketDataDemand } from "@sigla/shared-kernel";
import { useDelegations } from "@sigla/trade-execution";
import { currentDelegation } from "@sigla/trade-execution/shell";

import { useBotOwnerSession } from "../bot/useBotOwnerSession";
import { useBackupOverview } from "../wallet/backup-recovery/useBackupOverview";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface NeedsAttention {
  /** 未备份的账户数；不需要提醒时 `undefined`。 */
  readonly backupAtRiskAccounts: number | undefined;
  /** Bot 交易授权剩余整天数（向上取整，≥ 1）；不需要提醒时 `undefined`。 */
  readonly botTradingDaysLeft: number | undefined;
}

export function useNeedsAttention(demand: MarketDataDemand): NeedsAttention {
  const overview = useBackupOverview();
  const session = useBotOwnerSession();
  const delegations = useDelegations(session, demand);

  const backupAtRiskAccounts =
    overview?.status === "atRisk" ? Math.max(overview.atRiskAccounts, 1) : undefined;

  let botTradingDaysLeft: number | undefined;
  if (delegations.data !== undefined) {
    const nowMs = delegations.dataUpdatedAt;
    const current = currentDelegation(delegations.data.delegations, "hl", nowMs);
    if (current.expiringSoon && current.delegation !== null) {
      botTradingDaysLeft = Math.max(Math.ceil((current.delegation.validUntil - nowMs) / DAY_MS), 1);
    }
  }

  return { backupAtRiskAccounts, botTradingDaysLeft };
}
