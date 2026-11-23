import type { JSX } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine } from "lucide-react";

import { useAccountMode, useMasterAddress } from "@sigla/account";
import { isPerpsSpotTransferVisible } from "@sigla/account/shell";
import { useAccountSummary } from "@sigla/perps";
import { useAccountModeSummary } from "@sigla/portfolio";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { cn } from "@sigla/uikit";
import { FlatButton } from "@sigla/uikit/ui/flat";

import { useMaskBalances } from "@/account";
import { FreshnessFrame } from "@/platform/realtime/FreshnessMark";

import { AccountModeSummaryContent } from "./AccountModeSummaryContent";

interface AccountSummaryViewProps {
  readonly onDeposit: () => void;
  readonly onInternalTransfer?: () => void;
  readonly onWithdraw: () => void;
  readonly className?: string;
}

interface AccountActionsProps {
  readonly onDeposit: () => void;
  readonly onInternalTransfer: (() => void) | undefined;
  readonly onWithdraw: () => void;
}

/** 稿 `PCAccountPanel` 标题下两钮：等权 `surface`（= uikit secondary）、带图标；分离账户（Manual）多一钮划转。 */
function AccountActions({ onDeposit, onInternalTransfer, onWithdraw }: AccountActionsProps) {
  return (
    <div
      className={cn("grid w-full gap-2", onInternalTransfer ? "grid-cols-3" : "grid-cols-2")}
      data-testid="trade-account-actions"
    >
      <FlatButton
        type="button"
        variant="secondary"
        size="small"
        leftIcon={<ArrowDownToLine />}
        data-testid="trade-account-deposit"
        onClick={onDeposit}
      >
        <Trans>Deposit</Trans>
      </FlatButton>
      {onInternalTransfer && (
        <FlatButton
          type="button"
          variant="secondary"
          size="small"
          leftIcon={<ArrowLeftRight />}
          data-testid="trade-account-internal-transfer"
          onClick={onInternalTransfer}
        >
          <Trans>Perps ⇄ Spot</Trans>
        </FlatButton>
      )}
      <FlatButton
        type="button"
        variant="secondary"
        size="small"
        leftIcon={<ArrowUpFromLine />}
        data-testid="trade-account-withdraw"
        onClick={onWithdraw}
      >
        <Trans>Withdraw</Trans>
      </FlatButton>
    </div>
  );
}

export function AccountSummaryView({
  onDeposit,
  onInternalTransfer,
  onWithdraw,
  className,
}: AccountSummaryViewProps): JSX.Element {
  const masterAddress = useMasterAddress();
  const accountMode = useAccountMode(masterAddress, ACTIVE_MARKET_DATA_DEMAND).data;
  const summary = useAccountModeSummary(masterAddress, ACTIVE_MARKET_DATA_DEMAND);
  // 摘要 = perp + spot 两条 channel 的最差态（ADR-0324 决定 1）；共享同一份 feed，不多开订阅。
  const { freshness } = useAccountSummary(masterAddress, ACTIVE_MARKET_DATA_DEMAND);
  const { t } = useLingui();
  const maskBalances = useMaskBalances();
  const perpsSpotTransferVisible = isPerpsSpotTransferVisible(masterAddress, accountMode);
  const visibleInternalTransfer =
    onInternalTransfer !== undefined && perpsSpotTransferVisible ? onInternalTransfer : undefined;

  return (
    <section
      className={cn("trade-card flex shrink-0 flex-col", className)}
      data-testid="trade-account-panel"
      aria-label={t`Account`}
    >
      <div className="border-border mb-3 flex h-[40px] w-full items-center border-b px-2">
        <AccountActions
          onDeposit={onDeposit}
          onInternalTransfer={visibleInternalTransfer}
          onWithdraw={onWithdraw}
        />
      </div>

      <h2 className="text-label flex shrink-0 items-center px-3 font-normal">
        <Trans>Account</Trans>
      </h2>
      {/* 块序：Deposit / Withdraw 紧贴标题、数据行随后 */}
      <div
        className="text-label flex flex-1 flex-col gap-2 p-3"
        data-testid="trade-account-summary"
      >
        <FreshnessFrame
          freshness={masterAddress ? freshness : "fresh"}
          notice={{
            stale: t`Account data is delayed.`,
            lost: t`Live account updates lost. Showing the last known values.`,
          }}
        >
          <AccountModeSummaryContent
            key={masterAddress ?? "disconnected"}
            summary={summary}
            hideBalances={maskBalances}
          />
        </FreshnessFrame>
      </div>
    </section>
  );
}
