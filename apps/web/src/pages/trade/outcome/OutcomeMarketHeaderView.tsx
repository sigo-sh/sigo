import type { ReactNode } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import BigNumber from "bignumber.js";

import { useActiveOutcomeMarket, useOutcomeHeaderStats } from "@sigla/outcome";
import { useAssetCtx, usePerpMarket } from "@sigla/perps";
import {
  ACTIVE_MARKET_DATA_DEMAND,
  formatOfficialQuote,
  formatPercent,
  withThousands,
} from "@sigla/shared-kernel";
import { MarketStatCell } from "@sigla/widgets";

import { formatDailyChange, formatOutcomeHeaderPrice } from "../marketHeaderFormat";
import { OutcomeDetailsDialog } from "./OutcomeDetailsDialog";
import { countdownText, remainingMs } from "./outcomesPageViewModel";
import { useNowMs } from "./useNowMs";

export interface OutcomeMarketHeaderViewProps {
  readonly switcher?: ReactNode;
}

/** 官方 header OI 显示整数美元；2dp quote 金额门不覆盖这个口径。 */
function formatOpenInterest(value: BigNumber): string {
  // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding, quote-format-gate/no-bare-rounding-mode -- Outcome header OI 为 0dp 美元，官方 jne/we 口径，ADR-0132 四门未覆盖
  return `$${withThousands(value.toFixed(0, BigNumber.ROUND_HALF_UP))}`;
}

const DAILY_PRICE_FORMATTER = { formatOfficialPriceFormattedForDisplay: formatOutcomeHeaderPrice };

export function OutcomeMarketHeaderView({ switcher }: OutcomeMarketHeaderViewProps) {
  const { t } = useLingui();
  const { market } = useActiveOutcomeMarket(ACTIVE_MARKET_DATA_DEMAND);
  const oppositeCoin = market?.outcomeMarket.coinFor(market.side === "yes" ? "no" : "yes");
  const { ticker, openInterest } = useOutcomeHeaderStats(
    market?.coin,
    oppositeCoin,
    ACTIVE_MARKET_DATA_DEMAND,
  );
  const underlying = market?.browseMarket.recurring?.underlying;
  const underlyingMarket = usePerpMarket(underlying ?? "");
  const underlyingCtx = useAssetCtx(underlying, ACTIVE_MARKET_DATA_DEMAND);
  const mark =
    underlyingCtx?.markPx === undefined ? undefined : new BigNumber(underlyingCtx.markPx);
  const underlyingText =
    underlyingMarket && mark?.isFinite()
      ? underlyingMarket.formatOfficialPriceFormattedForDisplay(mark, mark)
      : "--";
  const settlesAt = market?.browseMarket.settlesAt;
  const nowMs = useNowMs(underlying !== undefined);
  const remaining = remainingMs(settlesAt, nowMs);
  const sideLabel = market?.sideLabel ?? "--";
  const chanceText =
    ticker?.chancePercent == null
      ? "--"
      : `${withThousands(formatPercent(ticker.chancePercent, 0))}%`;
  const daily = formatDailyChange(
    DAILY_PRICE_FORMATTER,
    ticker?.dailyChange,
    ticker?.mark ?? undefined,
  );
  const baseVolume =
    ticker?.baseVolume == null
      ? undefined
      : `${withThousands(ticker.baseVolume.toString())} ${t`Shares`}`;
  const isMultiSlot = (market?.browseMarket.slots.length ?? 0) > 1;

  return (
    <header
      data-testid="market-header"
      data-outcome-coin={market?.coin}
      className="trade-card text-label flex h-11 w-full max-w-full shrink-0 items-center gap-4 overflow-x-auto overflow-y-hidden px-2"
    >
      {switcher}
      {market && (
        <>
          {isMultiSlot && (
            <span
              data-testid="outcome-slot"
              className="bg-fill text-foreground rounded-control shrink-0 px-1.5 py-0.5 leading-4 whitespace-nowrap"
            >
              {market.slot.name}
            </span>
          )}
          <OutcomeDetailsDialog details={market.browseMarket.settlementDetails} />
        </>
      )}
      <div className="bg-border h-5 w-px shrink-0" />
      {underlying !== undefined && (
        <MarketStatCell
          label={<Trans>{underlying} Price / Countdown</Trans>}
          value={`${underlyingText} / ${remaining === null ? "--" : countdownText(remaining)}`}
          testid="outcome-recurring"
        />
      )}
      <MarketStatCell label={<Trans>% Chance</Trans>} value={chanceText} testid="outcome-chance" />
      <MarketStatCell
        label={<Trans>Price ({sideLabel})</Trans>}
        value={ticker?.price == null ? "--" : formatOutcomeHeaderPrice(ticker.price)}
        testid="outcome-price"
      />
      <MarketStatCell
        label={<Trans>24h Change</Trans>}
        value={ticker?.dailyChange == null ? "--" : daily.text}
        valueClassName={daily.className}
        testid="outcome-change"
      />
      <MarketStatCell
        label={<Trans>24h Volume</Trans>}
        value={
          ticker?.quoteVolume == null || market === undefined
            ? "--"
            : `${formatOfficialQuote(ticker.quoteVolume)} ${market.slot.quoteToken}`
        }
        {...(baseVolume === undefined ? {} : { tooltip: baseVolume })}
        testid="outcome-volume"
      />
      <MarketStatCell
        label={<Trans>Open Interest</Trans>}
        value={openInterest == null ? "--" : formatOpenInterest(openInterest)}
        testid="outcome-open-interest"
      />
    </header>
  );
}
