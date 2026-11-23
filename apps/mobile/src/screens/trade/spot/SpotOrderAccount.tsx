// 现货可用额行——紧贴 Size 输入与滑杆（稿 L533 "account state — always sits with the size input it
// constrains"），与 perps `PerpsOrderAccount` 同一枚 `TicketAvailableRow`。
//
// 买看 quote、卖看 base：都是「我有多少可花」。不另印 Max——现货无杠杆，卖侧 Max 就是按 lot 取整的
// base 余额、买侧是 quote 余额 ÷ 价，等于把 Available 换个单位再印一遍；上限由滑杆 100% 与提交键的
// `≈ size` 承接。
import { formatCapacityQuote } from "@sigla/shared-kernel";
import { useSpotOrderTicketSelection, type SpotMarket } from "@sigla/spot";
import { useHideBalances } from "@sigla/trade-settings";

import { maskBalance } from "../../../platform/format/maskPnl";
import { DepositShortcut } from "../DepositShortcut";
import { useSpotOrderTicketContext } from "../spotOrderTicketContext";
import { TICKET_DASH, TicketAvailableRow } from "../TicketRows";

export function SpotOrderAccount({ market }: { readonly market: SpotMarket }) {
  const ticket = useSpotOrderTicketContext();
  const fields = useSpotOrderTicketSelection(ticket, ({ fields }) => ({
    side: fields.side,
    availableBase: fields.availableBase,
    availableQuote: fields.availableQuote,
    hasAvailableBase: fields.hasAvailableBase,
    hasAvailableQuote: fields.hasAvailableQuote,
  }));
  const isBuy = fields.side === "buy";
  const hasAvailable = isBuy ? fields.hasAvailableQuote : fields.hasAvailableBase;
  // 可用额是余额，属 Hide balances 辖域（ADR-0137，同 web Available to Trade）；`—` 占位不遮。
  const hideBalances = useHideBalances();

  return (
    <TicketAvailableRow
      testID="spot-order-available"
      value={
        !hasAvailable
          ? TICKET_DASH
          : maskBalance(
              isBuy
                ? `${formatCapacityQuote(fields.availableQuote)} ${market.quoteDisplayName}`
                : `${market.formatSizeFormatted(fields.availableBase)} ${market.baseDisplayName}`,
              hideBalances,
            )
      }
      // 买看 quote、卖看 base 只改数值口径，充值去处两侧同一处（SIGLA-598）。
      adornment={<DepositShortcut testID="spot-order-available-deposit" coin={market.name} />}
    />
  );
}
