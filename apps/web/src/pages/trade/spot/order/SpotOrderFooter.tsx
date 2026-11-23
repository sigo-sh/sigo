import type { JSX, ReactNode } from "react";
import { Trans } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import {
  formatOfficialQuote,
  formatRatioPercent,
  safeBNNullable,
  withThousands,
} from "@sigla/shared-kernel";
import type { SpotMarket, SpotOrderConfirmationFeeRates, SpotOrderTypeTab } from "@sigla/spot";
import { useMaxSlippageBps } from "@sigla/trade-settings";
import { MaxSlippageTrigger } from "@sigla/trade-settings/web";
import {
  formatFeeRatePercent,
  formatMakerFeePercent,
  maxSlippageBpsToPercent,
  type FooterCell,
} from "@sigla/trading-kernel";

import { OrderFeeExplanation, SlippageInfoText } from "../../OrderFeeExplanation";
import { OrderInfoLabel } from "../../OrderInfoLabel";

const NOT_APPLICABLE = "N/A";
const DASH = "--";

/** 值状态 → 文案：`notApplicable` 印 `N/A`、`unknown` 印 `--`（ADR-0107 Addendum B4）。 */
function formatCell<T>(cell: FooterCell<T>, format: (value: T) => string): string {
  if (cell.kind === "value") return format(cell.value);
  return cell.kind === "notApplicable" ? NOT_APPLICABLE : DASH;
}

function formatRate(rate: string | undefined): string {
  const parsed = safeBNNullable(rate);
  return parsed === null ? DASH : `${withThousands(formatRatioPercent(parsed, 4))}%`;
}

function formatSlippagePercent(ratio: BigNumber): string {
  return ratio.isZero() ? "0%" : `${withThousands(formatRatioPercent(ratio, 4))}%`;
}

function InfoRow({
  label,
  value,
  testId,
  tooltip,
}: {
  label: ReactNode;
  value: ReactNode;
  testId?: string;
  tooltip?: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between">
      {tooltip === undefined ? (
        <span className="text-muted-foreground">{label}</span>
      ) : (
        <OrderInfoLabel tooltip={tooltip}>{label}</OrderInfoLabel>
      )}
      <span className="text-muted-foreground font-mono tabular-nums" data-testid={testId}>
        {value}
      </span>
    </div>
  );
}

export function SpotOrderFooter({
  feeRates,
  market,
  orderType,
  orderValue,
  slippage,
}: {
  /** 票据发布的本单适用费率（HL 现货费率 + 卖单 builder fee）。 */
  feeRates: SpotOrderConfirmationFeeRates | undefined;
  market: SpotMarket;
  orderType: SpotOrderTypeTab;
  orderValue: FooterCell<BigNumber>;
  /** 内核按原始盘口吃档估算的该侧滑点比率。 */
  slippage: FooterCell<BigNumber>;
}): JSX.Element {
  const maxSlippageBps = useMaxSlippageBps();
  // Order Value 两种空态同印 `--`（与 perps footer 同口径）。
  const orderValueText =
    orderValue.kind === "value"
      ? `${formatOfficialQuote(orderValue.value)} ${market.quoteDisplayName}`
      : DASH;
  // 与 perps footer 同构（同一条 i18n 消息）：Max 可点，就地弹窗调最大滑点。
  const slippageText = (
    <Trans>
      Est: <span>{formatCell(slippage, formatSlippagePercent)}</span> / Max:{" "}
      <MaxSlippageTrigger data-testid="spot-max-slippage">
        {maxSlippageBpsToPercent(maxSlippageBps)}%
      </MaxSlippageTrigger>
    </Trans>
  );
  const feesText = `${formatRate(feeRates?.takerRate)} / ${formatRate(feeRates?.makerRate)}`;
  const takerFee = formatFeeRatePercent(feeRates?.takerRate, 4);
  const makerFee = formatMakerFeePercent(feeRates?.makerRate, 4);

  return (
    <div
      className="border-border/50 text-label flex flex-col gap-1.5 border-t px-3 pt-3 pb-3"
      data-testid="spot-order-footer"
    >
      <InfoRow
        label={<Trans>Order Value</Trans>}
        value={orderValueText}
        testId="spot-order-value"
      />
      {orderType === "market" && (
        <InfoRow
          label={<Trans>Slippage</Trans>}
          value={slippageText}
          testId="spot-order-slippage"
          tooltip={<SlippageInfoText />}
        />
      )}
      <InfoRow
        label={<Trans>Fees</Trans>}
        value={feesText}
        testId="spot-order-fees"
        tooltip={
          <OrderFeeExplanation
            takerFee={takerFee}
            makerFee={makerFee.percent}
            makerIsRebate={makerFee.isRebate}
          />
        }
      />
    </div>
  );
}
