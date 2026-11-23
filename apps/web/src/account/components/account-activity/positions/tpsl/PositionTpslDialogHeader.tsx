import type { JSX } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import type { PerpMarket, Position } from "@sigla/perps";
import { cn } from "@sigla/uikit/lib/utils";
import { DialogHeader, DialogTitle } from "@sigla/uikit/ui/dialog";

export function PositionTpslDialogHeader({
  position,
  market,
  markPrice,
}: {
  readonly position: Position;
  readonly market: PerpMarket;
  readonly markPrice: string | undefined;
}): JSX.Element {
  const { t } = useLingui();
  const sideLabel = position.isLong ? "LONG" : "SHORT";
  const sideClass = position.isLong ? "text-long" : "text-short";
  const formattedMark =
    markPrice !== undefined
      ? `${market.formatOfficialPriceFormattedForDisplay(markPrice, markPrice)} USDC`
      : "—";

  return (
    <DialogHeader>
      <DialogTitle>
        <Trans>TP/SL for Position</Trans>
      </DialogTitle>
      <div className="flex items-center gap-2">
        <span className={cn("text-label", sideClass)}>{sideLabel}</span>
        <span className="bg-fill-2 text-muted-foreground rounded-control text-label px-1.25 py-px">
          <Trans>{position.leverage}x</Trans>
        </span>
      </div>
      {/* 桌面四列按内容宽排开、两端对齐（稿 repeat(4,auto) + space-between），长值不再被等分列截断 */}
      <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-[repeat(4,auto)] sm:justify-between">
        <Stat label={t`Market`} value={market.displayName} />
        <Stat
          label={t`Position`}
          value={`${market.formatSizeFormatted(position.absSize)} ${position.coin}`}
        />
        <Stat
          label={t`Entry Price`}
          value={`${market.formatOfficialPriceFormattedForDisplay(position.entryPrice, position.entryPrice)} USDC`}
        />
        <Stat label={t`Mark Price`} value={formattedMark} />
      </div>
    </DialogHeader>
  );
}

function Stat({ label, value }: { readonly label: string; readonly value: string }): JSX.Element {
  return (
    <div className="flex min-w-0 flex-col items-start gap-1">
      <span className="text-muted-foreground text-label">{label}</span>
      <span className="text-foreground text-label max-w-full truncate">{value}</span>
    </div>
  );
}
