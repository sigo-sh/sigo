import type { JSX } from "react";
import type BigNumber from "bignumber.js";

import { formatFundingCountdown } from "@sigla/perps/shell";

import { toPercentString } from "../marketHeaderFormat";

interface FundingStatValueProps {
  readonly fundingRate: BigNumber | undefined;
  readonly countdownSeconds: number;
}

export function FundingStatValue({
  fundingRate,
  countdownSeconds,
}: FundingStatValueProps): JSX.Element {
  const countdownText = formatFundingCountdown(countdownSeconds) || "--:--:--";
  if (fundingRate === undefined) return <span className="text-foreground">—</span>;

  return (
    <>
      <span className="text-primary">{toPercentString(fundingRate, 4)}</span>
      <span className="text-foreground ml-2.5">{countdownText}</span>
    </>
  );
}
