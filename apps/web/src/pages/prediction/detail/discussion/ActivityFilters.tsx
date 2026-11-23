import type { ChangeEvent, ReactElement } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import { NativeSelect, NativeSelectOption } from "@sigla/uikit/ui/native-select";

export interface ActivityMarketOption {
  readonly id: string;
  readonly label: string;
  readonly assetIds: readonly string[];
}

export type ActivityMinimumUsd = "none" | "10" | "100" | "1000" | "10000" | "100000";

interface ActivityFiltersProps {
  readonly markets: readonly ActivityMarketOption[];
  readonly marketId: string;
  readonly minimumUsd: ActivityMinimumUsd;
  readonly onMarketChange: (marketId: string) => void;
  readonly onMinimumUsdChange: (minimumUsd: ActivityMinimumUsd) => void;
}

export function ActivityFilters({
  markets,
  marketId,
  minimumUsd,
  onMarketChange,
  onMinimumUsdChange,
}: ActivityFiltersProps): ReactElement {
  const { t } = useLingui();
  const handleMarketChange = (event: ChangeEvent<HTMLSelectElement>) => {
    onMarketChange(event.target.value);
  };
  const handleMinimumUsdChange = (event: ChangeEvent<HTMLSelectElement>) => {
    onMinimumUsdChange(event.target.value as ActivityMinimumUsd);
  };

  return (
    <div className="flex flex-wrap items-center gap-2 pb-2" data-testid="activity-filters">
      {markets.length > 1 && (
        <NativeSelect
          aria-label={t({ message: "Market", context: "prediction-market-filter" })}
          value={marketId}
          onChange={handleMarketChange}
          size="sm"
          className="max-w-full"
        >
          <NativeSelectOption value="all">
            <Trans>All markets</Trans>
          </NativeSelectOption>
          {markets.map((market) => (
            <NativeSelectOption key={market.id} value={market.id}>
              {market.label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      )}

      <NativeSelect
        aria-label={t`Minimum amount`}
        value={minimumUsd}
        onChange={handleMinimumUsdChange}
        size="sm"
        className="max-w-full"
      >
        <NativeSelectOption value="none">
          <Trans>None</Trans>
        </NativeSelectOption>
        <NativeSelectOption value="10">{"$10"}</NativeSelectOption>
        <NativeSelectOption value="100">{"$100"}</NativeSelectOption>
        <NativeSelectOption value="1000">{"$1k"}</NativeSelectOption>
        <NativeSelectOption value="10000">{"$10k"}</NativeSelectOption>
        <NativeSelectOption value="100000">{"$100k"}</NativeSelectOption>
      </NativeSelect>
    </div>
  );
}
