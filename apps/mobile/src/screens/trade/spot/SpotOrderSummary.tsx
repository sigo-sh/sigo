// 现货下单摘要（SIGLA-594 / ADR-0117）—— `Order Value / Entry Price / Fees` 三行。
//
// **没有 Liq. Price**：现货不会被清算（稿 L472 `!isSpot`），是**缺席**不是留空（ADR-0117）。
// Available 不在这里：它紧贴 Size 输入，见 `SpotOrderAccount`。
//
// Fees 印**费率**而非金额：现货 ticket 的 footer 不发费用投影，壳里拿 orderValue × rate 自己乘
// 就是把公式写进渲染层（派生归读模型）。费率读票据发布的本单适用费率（HL 现货档 + 卖单 builder fee），
// 与确认页、web 现货 footer 同源。
//
// Entry Price 的锚点读内核发布的 `referencePrice`（限价档 = 限价、Chase = 当前追价价、其余 = mid），
// 与 `maxSize` 同一条规则；壳只挑标签（非限价档换成 `Est. Entry` 明示它是估算），不重挑价源。
import { View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import { formatOfficialQuote, safeBNNullable } from "@sigla/shared-kernel";
import { useSpotOrderTicketSelection, type SpotMarket } from "@sigla/spot";
import { feeRateInfoText } from "@sigla/trading-kernel/headless";

import { formatFeeRate } from "../feeRatePresentation";
import { useSpotOrderTicketContext } from "../spotOrderTicketContext";
import { TICKET_DASH, TicketSummaryRow } from "../TicketRows";

export function SpotOrderSummary({ market }: { readonly market: SpotMarket }) {
  const { t, i18n } = useLingui();
  const ticket = useSpotOrderTicketContext();
  const fields = useSpotOrderTicketSelection(ticket, ({ fields }) => ({
    side: fields.side,
    orderType: fields.orderType,
    referencePrice: fields.referencePrice,
    feeRates: fields.feeRates,
  }));
  const fees = fields.feeRates;
  const verdict = useSpotOrderTicketSelection(ticket, (snapshot) => snapshot[snapshot.fields.side]);
  const orderValue = verdict.footer.orderValue;
  const isLimit = fields.orderType === "limit";
  const entryPrice = fields.referencePrice;
  const hasEntryPrice = entryPrice !== "" && safeBNNullable(entryPrice) !== null;

  return (
    <View testID="spot-order-summary" className="gap-px">
      <TicketSummaryRow
        testID="spot-order-value"
        label={<Trans>Order Value</Trans>}
        value={
          orderValue.kind === "value"
            ? `${formatOfficialQuote(orderValue.value)} ${market.quoteDisplayName}`
            : TICKET_DASH
        }
      />
      <TicketSummaryRow
        testID="spot-order-entry-price"
        label={isLimit ? t`Entry Price` : t`Est. Entry`}
        value={
          hasEntryPrice
            ? market.formatOfficialPriceFormattedForDisplay(entryPrice, entryPrice)
            : TICKET_DASH
        }
      />
      <TicketSummaryRow
        testID="spot-order-fees"
        label={<Trans>Fees</Trans>}
        value={`${formatFeeRate(fees?.takerRate)} / ${formatFeeRate(fees?.makerRate)}`}
        info={{
          title: t`Fees`,
          description: feeRateInfoText(fees?.takerRate, fees?.makerRate, 3, i18n),
          testID: "spot-order-fees-info",
        }}
      />
    </View>
  );
}
