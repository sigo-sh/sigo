import { useState } from "react";
import { Trans } from "@lingui/react/macro";

import type { DailyUserVolumeHistory } from "@sigla/perps";
import { calculateMakerVolumeShare } from "@sigla/perps/shell";
import { formatMakerVolumeShare } from "@sigla/portfolio/shell";
import { maskBalance } from "@sigla/trade-settings";
import { cn, DataTableSortButton } from "@sigla/uikit";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";

import { useMaskBalances } from "@/account";
import { formatUsd } from "@/platform/format/amountFormat";

import { mutedTextClassName } from "../styles";
import type { ModalTableRow } from "../types";
import { PortfolioDataState } from "./PortfolioDataState";
import { ModalTable } from "./tables";
import {
  DEFAULT_VOLUME_HISTORY_SORT,
  nextVolumeHistorySort,
  sortVolumeHistory,
  type VolumeHistorySortKey,
} from "./volumeHistorySort";

const VOLUME_HISTORY_COLUMNS: ReadonlyArray<{
  readonly key: VolumeHistorySortKey;
  readonly label: string;
}> = [
  { key: "date", label: "Date" },
  { key: "exchangeVolume", label: "Exchange Volume" },
  { key: "weightedMakerVolume", label: "Your Weighted Maker Volume" },
  { key: "weightedTakerVolume", label: "Your Weighted Taker Volume" },
];

function volumeHistoryRows(
  history: ReadonlyArray<DailyUserVolumeHistory>,
  maskBalances: boolean,
): ReadonlyArray<ModalTableRow> {
  return history.map((row) => ({
    id: row.date,
    cells: [
      row.date,
      // Exchange Volume 是全所公共量，不随 Hide Balances 遮（与 mobile 口径一致）。
      formatUsd(row.exchangeVolume.toFixed()),
      maskBalance(formatUsd(row.weightedMakerVolume.toFixed()), maskBalances),
      maskBalance(formatUsd(row.weightedTakerVolume.toFixed()), maskBalances),
    ],
  }));
}

export function VolumeDialog({
  open,
  history,
  isLoading,
  isError,
  onRetry,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly history: ReadonlyArray<DailyUserVolumeHistory>;
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly onRetry?: (() => void) | undefined;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const [sort, setSort] = useState(DEFAULT_VOLUME_HISTORY_SORT);
  const maskBalances = useMaskBalances();
  const rows = volumeHistoryRows(sortVolumeHistory(history, sort), maskBalances);
  const share = formatMakerVolumeShare(calculateMakerVolumeShare(history));
  const titles = VOLUME_HISTORY_COLUMNS.map(({ key, label }) => (
    <DataTableSortButton
      key={key}
      direction={sort.key === key ? sort.direction : null}
      onClick={() => setSort((current) => nextVolumeHistorySort(current, key))}
    >
      {label}
    </DataTableSortButton>
  ));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="xl" className="max-h-[calc(100vh-48px)] overflow-auto">
        <DialogHeader>
          <DialogTitle>
            <Trans>Your Volume History</Trans>
          </DialogTitle>
          <DialogDescription className="sr-only">
            <Trans>Dates are based on UTC time zone and exclude the current day.</Trans>
          </DialogDescription>
        </DialogHeader>
        <PortfolioDataState
          isLoading={isLoading}
          isError={isError}
          isEmpty={rows.length === 0}
          onRetry={onRetry}
        >
          <ModalTable rows={rows} titles={titles} />
        </PortfolioDataState>
        <p className={cn("text-label leading-5 font-medium", mutedTextClassName)}>
          <Trans>
            Dates are based on UTC time zone and do not include the current day. Your 14D maker
            volume share is {share}%. Perps, spot, and outcome volume are counted together to
            determine your fee tier, and spot and outcome volume counts double toward your fee tier.
          </Trans>
        </p>
      </DialogContent>
    </Dialog>
  );
}
