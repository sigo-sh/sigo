import type { ReactNode } from "react";
import { Trans } from "@lingui/react/macro";

import type { UserFeeRates } from "@sigla/perps";
import { formatFeeRate } from "@sigla/portfolio/shell";
import { StatTile } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";

import type { FeeMarket } from "../types";
import { UnavailableAction } from "../UnavailableAction";
import { SelectMenu } from "./SelectMenu";
import { ValueSkeleton } from "./text";

const LINK_ACTION_CLASS = "h-auto px-0 py-0 text-label leading-4 font-medium";

function feeMarketLabel(market: string) {
  return market === "Perps" ? <Trans>Perps</Trans> : <Trans>Spot</Trans>;
}

/** 与账户动作门同形（结构兼容，不跨区块 import）：ready 可点，unavailable 置灰并给原因。 */
export type FeesCardLinkStaking =
  | { readonly status: "ready" }
  | { readonly status: "unavailable"; readonly reason: "connectRequired" | "masterRequired" };

function linkStakingBlockReason(reason: "connectRequired" | "masterRequired"): ReactNode {
  switch (reason) {
    case "connectRequired":
      return <Trans>Connect a wallet to link staking accounts.</Trans>;
    case "masterRequired":
      return <Trans>Staking linking is only available from your master account.</Trans>;
  }
}

export function FeesCard({
  market,
  rates,
  isLoading,
  onMarketChange,
  linkStaking,
  onViewSchedule,
  onLinkStaking,
}: {
  readonly market: FeeMarket;
  readonly rates: UserFeeRates | undefined;
  readonly isLoading: boolean;
  readonly onMarketChange: (market: FeeMarket) => void;
  readonly linkStaking: FeesCardLinkStaking;
  readonly onViewSchedule: () => void;
  readonly onLinkStaking: () => void;
}) {
  return (
    <StatTile
      data-testid="portfolio-fees-card"
      aria-busy={isLoading}
      label={
        <span className="flex items-center justify-between gap-2">
          <Trans>Fees (Taker / Maker)</Trans>
          <span className="-my-1" data-testid="portfolio-fee-market">
            <SelectMenu
              value={market}
              options={["Perps", "Spot"]}
              renderLabel={feeMarketLabel}
              onChange={(value) => onMarketChange(value as FeeMarket)}
            />
          </span>
        </span>
      }
      value={
        <span className="text-title-lg" data-testid="portfolio-fee-rates">
          {isLoading ? (
            <ValueSkeleton className="h-5 w-37.5" />
          ) : (
            `${formatFeeRate(rates?.takerRate)} / ${formatFeeRate(rates?.makerRate)}`
          )}
        </span>
      }
      change={
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 font-sans">
          <Button
            className={LINK_ACTION_CLASS}
            type="button"
            variant="link"
            size="small"
            onClick={onViewSchedule}
          >
            <Trans>View fee schedule</Trans>
          </Button>
          {/* 质押折扣只对交易账户生效，入口跟费率放一起（SIGLA-1796，ADR-0164）。 */}
          {linkStaking.status === "ready" ? (
            <Button
              className={LINK_ACTION_CLASS}
              type="button"
              variant="link"
              size="small"
              data-testid="portfolio-link-staking"
              onClick={onLinkStaking}
            >
              <Trans>Link staking</Trans>
            </Button>
          ) : (
            <UnavailableAction
              className={LINK_ACTION_CLASS}
              type="button"
              variant="link"
              size="small"
              data-testid="portfolio-link-staking"
              reason={linkStakingBlockReason(linkStaking.reason)}
            >
              <Trans>Link staking</Trans>
            </UnavailableAction>
          )}
        </span>
      }
    />
  );
}
