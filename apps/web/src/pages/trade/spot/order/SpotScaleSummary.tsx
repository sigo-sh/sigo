import type { JSX, ReactNode } from "react";
import { Trans } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import { formatOfficialQuote } from "@sigla/shared-kernel";
import type { SpotMarket, SpotOrderConfirmationFeeRates, SpotScaleLadder } from "@sigla/spot";
import type { FooterCell } from "@sigla/trading-kernel";

import { formatSpotFeeRatePair } from "./spotFeeRate";

const DASH = "--";

function formatScaleLegText(market: SpotMarket, leg: SpotScaleLadder["suborders"][number]): string {
  const size = market.formatSizeFormatted(leg.size);
  // leg.price 由 spotScaleLadder 计算器量化到合法 tick（提交同源）；这里只补尾零 + 千分位。
  const price = market.formatOfficialPriceFormattedForDisplay(leg.price, leg.price);
  return `${size} ${market.baseDisplayName} @ ${price} ${market.quoteDisplayName}`;
}

function SummaryRow({
  label,
  value,
  testId,
}: {
  readonly label: ReactNode;
  readonly value: ReactNode;
  readonly testId?: string;
}): JSX.Element {
  return (
    <div className="flex items-center justify-between">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-muted-foreground font-mono tabular-nums" data-testid={testId}>
        {value}
      </span>
    </div>
  );
}

export function SpotScaleSummary({
  feeRates,
  market,
  ladder,
  orderValue,
}: {
  /** 票据发布的本单适用费率（HL 现货费率 + 卖单 builder fee）。 */
  readonly feeRates: SpotOrderConfirmationFeeRates | undefined;
  readonly market: SpotMarket;
  readonly ladder: SpotScaleLadder | null;
  readonly orderValue: FooterCell<BigNumber>;
}): JSX.Element {
  const first = ladder?.suborders[0];
  const last = ladder?.suborders[ladder.suborders.length - 1];

  return (
    <div
      className="border-border/50 text-label flex flex-col gap-1.5 border-t px-3 pt-3 pb-3"
      data-testid="spot-scale-summary"
    >
      <SummaryRow
        label={<Trans>Start</Trans>}
        value={first ? formatScaleLegText(market, first) : DASH}
      />
      <SummaryRow
        label={<Trans>End</Trans>}
        value={last ? formatScaleLegText(market, last) : DASH}
      />
      <SummaryRow
        label={<Trans>Order Value</Trans>}
        value={
          orderValue.kind === "value"
            ? `${formatOfficialQuote(orderValue.value)} ${market.quoteDisplayName}`
            : DASH
        }
        testId="spot-scale-order-value"
      />
      <SummaryRow label={<Trans>Fees</Trans>} value={formatSpotFeeRatePair(feeRates ?? {})} />
    </div>
  );
}
