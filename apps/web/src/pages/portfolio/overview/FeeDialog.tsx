import { Trans } from "@lingui/react/macro";

import type { FeeTierRow, MakerRebateTierRow, UserFeeTiers } from "@sigla/perps";
import {
  formatDiscountPercent,
  formatFeeRate,
  formatFeeVolumeBound,
  formatRebateRate,
  formatRebateShare,
  formatStakedHype,
} from "@sigla/portfolio/shell";
import { ACTIVE_MARKET_DATA_DEMAND, type Address } from "@sigla/shared-kernel";
import { useStakingSummary } from "@sigla/staking";
import { cn } from "@sigla/uikit";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";

import { mutedTextClassName } from "../styles";
import type { ModalTableRow } from "../types";
import { ModalTable } from "./tables";

/** Tier 0 印上沿（`≤ $5,000,000`），其余印下限（`> $5,000,000`）；无上沿的 Tier 0 印 `> $0`。 */
function volumeLabel(row: FeeTierRow): string {
  if (row.tier === 0 && row.volumeUpToUsdc !== undefined) {
    return `≤ ${formatFeeVolumeBound(row.volumeUpToUsdc)}`;
  }
  return `> ${formatFeeVolumeBound(row.volumeAboveUsdc)}`;
}

function feeTierRows(rows: ReadonlyArray<FeeTierRow>): ModalTableRow[] {
  return rows.map((row) => ({
    id: `tier-${row.tier}`,
    highlight: row.isCurrent,
    cells: [
      String(row.tier),
      volumeLabel(row),
      formatFeeRate(row.perps.takerRate),
      formatFeeRate(row.perps.makerRate),
      formatFeeRate(row.spot.takerRate),
      formatFeeRate(row.spot.makerRate),
    ],
  }));
}

function rebateRows(rows: ReadonlyArray<MakerRebateTierRow>): ModalTableRow[] {
  return rows.map((row) => ({
    id: `rebate-${row.tier}`,
    cells: [
      String(row.tier),
      `> ${formatRebateShare(row.makerShareAbove)}`,
      formatRebateRate(row.makerRate),
    ],
  }));
}

export function FeeDialog({
  open,
  onOpenChange,
  tiers,
  address,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** 缺席 = 还没读到 / 响应没带 `feeSchedule`：不画档位表，不伪造 Tier 0 与 0% 折扣。 */
  readonly tiers: UserFeeTiers | undefined;
  /** 账户地址：弹窗打开才读 delegatorSummary 取已委托 HYPE；未读到时只印折扣百分比。 */
  readonly address: Address | undefined;
}) {
  // 弹窗没开就不发 delegatorSummary（Portfolio 页多数访问从不开它）
  const stakedHype = useStakingSummary(open ? address : undefined, ACTIVE_MARKET_DATA_DEMAND).data
    ?.delegatedHype;
  const discount =
    tiers?.stakingDiscount === undefined
      ? undefined
      : formatDiscountPercent(tiers.stakingDiscount.discount);
  const staked = stakedHype === undefined ? undefined : formatStakedHype(stakedHype);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg" className="max-h-[calc(100vh-48px)] overflow-auto">
        <DialogHeader>
          <DialogTitle>
            <Trans>Fee Schedule</Trans>
          </DialogTitle>
          <DialogDescription className="sr-only">
            <Trans>Review the fee tiers and your staking discount.</Trans>
          </DialogDescription>
        </DialogHeader>
        {discount !== undefined && (
          <>
            <div
              className="bg-fill-2 rounded-container flex items-center justify-between gap-2.5 px-3 py-3"
              data-testid="fee-staking-discount"
            >
              <span className={cn("text-body font-semibold", mutedTextClassName)}>
                <Trans>Staking Discount / HYPE Staked</Trans>
              </span>
              <span className="text-label font-mono font-semibold">
                {staked === undefined ? (
                  discount
                ) : (
                  <Trans>
                    {discount} / {staked} HYPE
                  </Trans>
                )}
              </span>
            </div>
            <p className={cn("text-label leading-5 font-medium", mutedTextClassName)}>
              {staked === undefined ? (
                <Trans>
                  Your current staking discount is {discount}. Staking discounts are updated at the
                  end of each UTC day.
                </Trans>
              ) : (
                <Trans>
                  Your current staking discount is {discount} with {staked} HYPE staked. Staking
                  discounts are updated at the end of each UTC day.
                </Trans>
              )}
            </p>
          </>
        )}
        {tiers !== undefined && (
          <>
            <h3 className="text-body font-bold">
              <Trans>Fee Tiers</Trans>
            </h3>
            <ModalTable
              rows={feeTierRows(tiers.rows)}
              titles={[
                "Tier",
                "14D Volume",
                "Perps Taker",
                "Perps Maker",
                "Spot Taker",
                "Spot Maker",
              ]}
              leftColumns={2}
            />
            {tiers.rebateRows.length > 0 && (
              <>
                <h3 className="text-body font-bold">
                  <Trans>Maker Rebate Tiers</Trans>
                </h3>
                <ModalTable
                  rows={rebateRows(tiers.rebateRows)}
                  titles={["Tier", "14D Maker Volume Share", "Maker"]}
                  leftColumns={2}
                />
              </>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
