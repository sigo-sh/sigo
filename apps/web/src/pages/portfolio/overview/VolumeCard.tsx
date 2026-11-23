import { Trans } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import { maskBalance } from "@sigla/trade-settings";
import { StatTile } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";

import { useMaskBalances } from "@/account";
import { formatCompactUsd } from "@/platform/format/amountFormat";

import { ValueSkeleton } from "./text";

export function VolumeCard({
  volume,
  isLoading,
  onViewVolume,
}: {
  readonly volume: BigNumber | undefined;
  readonly isLoading: boolean;
  readonly onViewVolume: () => void;
}) {
  const maskBalances = useMaskBalances();
  return (
    <StatTile
      data-testid="portfolio-volume-card"
      aria-busy={isLoading}
      label={<Trans>14D Volume</Trans>}
      value={
        <span data-testid="portfolio-14d-volume">
          {isLoading ? (
            <ValueSkeleton className="h-6 w-24" />
          ) : (
            maskBalance(formatCompactUsd(volume), maskBalances)
          )}
        </span>
      }
      change={
        <Button
          className="text-label h-auto px-0 py-0 font-sans font-medium"
          type="button"
          variant="link"
          size="small"
          onClick={onViewVolume}
        >
          <Trans>View volume</Trans>
        </Button>
      }
    />
  );
}
