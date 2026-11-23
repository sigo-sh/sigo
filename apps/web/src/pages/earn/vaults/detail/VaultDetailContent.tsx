import { useRef, useState } from "react";
import { Trans } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import { maskBalance } from "@sigla/trade-settings";
import { StatTileGroup } from "@sigla/uikit";
import { Badge } from "@sigla/uikit/ui/badge";
import { Skeleton } from "@sigla/uikit/ui/skeleton";
import {
  useVaultRangePreference,
  type VaultDetail,
  type VaultPerformanceMetric,
  type VaultTransferIntent,
} from "@sigla/vaults";
import { vaultDetailRangeSelection, vaultDetailViewOf } from "@sigla/vaults/shell";

import { useMaskBalances } from "@/account";
import { DashboardTemplate } from "@/layout/templates/DashboardTemplate";

import { VaultDetailActions, VaultDetailTitle, VaultDetailToolbar } from "./VaultDetailHeader";
import { VaultDetailTables } from "./VaultDetailTables";
import { StatCard } from "./VaultDetailWidgets";
import { VaultHeroChart } from "./VaultHeroChart";
import { VaultInformationPanel } from "./VaultInformationPanel";
import { VaultTransferDialog, type VaultTransferMode } from "./VaultTransferDialog";

interface VaultDetailContentProps {
  readonly detail: VaultDetail;
  readonly onBack: () => void;
  readonly availableDepositUsdc: BigNumber | null;
  readonly isTransferPending: boolean;
  readonly isTransferUnconfirmed: boolean;
  readonly onTransfer: (intent: VaultTransferIntent) => void;
  /** 存取弹窗关闭（含「结果未确认」锁的复位点）。 */
  readonly onTransferClose: () => void;
}

export function VaultDetailContent({
  detail,
  onBack,
  availableDepositUsdc,
  isTransferPending,
  isTransferUnconfirmed,
  onTransfer,
  onTransferClose,
}: VaultDetailContentProps): React.ReactElement {
  const [range, setRange] = useVaultRangePreference();
  const [metric, setMetric] = useState<VaultPerformanceMetric>("pnl");
  const [transferMode, setTransferMode] = useState<VaultTransferMode | null>(null);
  const transferTrigger = useRef<HTMLButtonElement | null>(null);
  const openTransfer = (
    mode: VaultTransferMode,
    event: React.MouseEvent<HTMLButtonElement>,
  ): void => {
    transferTrigger.current = event.currentTarget;
    setTransferMode(mode);
  };
  const hidden = useMaskBalances();
  // 偏好缺档时只在渲染落档，不改另一vault仍可使用的持久化偏好。
  const { availableRanges, effectiveRange } = vaultDetailRangeSelection(detail, range);
  const view = vaultDetailViewOf(detail);
  const follower = detail.followerState;
  return (
    <DashboardTemplate
      data-testid="vault-detail"
      title={<VaultDetailTitle detail={detail} />}
      toolbar={<VaultDetailToolbar detail={detail} onBack={onBack} />}
      actions={
        <VaultDetailActions
          detail={detail}
          onDeposit={(event) => openTransfer("deposit", event)}
          onWithdraw={(event) => openTransfer("withdraw", event)}
        />
      }
      stats={
        <StatTileGroup>
          <StatCard
            testId="vault-detail-tvl"
            label={<Trans>TVL</Trans>}
            value={view.text.tvlInteger ?? "--"}
          />
          <StatCard
            testId="vault-detail-month-return"
            label={<Trans>Past Month Return</Trans>}
            value={
              detail.relationship === "child" ? (
                "-"
              ) : (
                <span className="flex items-center gap-2">
                  {view.text.pastMonthReturn}
                  <Badge>
                    <Trans>APR</Trans>
                  </Badge>
                </span>
              )
            }
            tone={detail.relationship === "child" ? "neutral" : view.aprTone}
          />
          <StatCard
            testId="vault-detail-your-deposits"
            label={<Trans>Your Deposits</Trans>}
            value={
              view.text.followerEquity === null
                ? "-"
                : maskBalance(view.text.followerEquity, hidden)
            }
          />
          <StatCard
            testId="vault-detail-alltime-earned"
            label={<Trans>All-time Earned</Trans>}
            value={follower ? maskBalance(view.allTimePnl.text, hidden) : "-"}
            tone={!hidden && follower ? view.allTimePnl.tone : "neutral"}
          />
        </StatTileGroup>
      }
    >
      <div className="grid min-w-0 gap-4 xl:grid-cols-2">
        <VaultInformationPanel detail={detail} range={effectiveRange} />
        <VaultHeroChart
          detail={detail}
          range={effectiveRange}
          availableRanges={availableRanges}
          metric={metric}
          onRangeChange={setRange}
          onMetricChange={setMetric}
        />
      </div>
      {transferMode !== null && (
        <VaultTransferDialog
          key={`${detail.id}:${transferMode}`}
          detail={detail}
          mode={transferMode}
          availableDepositUsdc={availableDepositUsdc}
          isTransferPending={isTransferPending}
          isTransferUnconfirmed={isTransferUnconfirmed}
          onTransfer={onTransfer}
          onClose={() => {
            setTransferMode(null);
            onTransferClose();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            transferTrigger.current?.focus();
          }}
        />
      )}
      <VaultDetailTables detail={detail} />
    </DashboardTemplate>
  );
}

export function VaultDetailSkeleton(): React.ReactElement {
  return (
    <div className="px-page-x py-section-gap flex w-full flex-col gap-4">
      <Skeleton className="h-10 w-80" />
      <div className="grid gap-4 xl:grid-cols-2">
        <Skeleton className="rounded-container h-[360px]" />
        <Skeleton className="rounded-container h-[360px]" />
      </div>
    </div>
  );
}
