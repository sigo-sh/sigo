// Scale 分批单专属输入：区间起/止价 + 子单数 + Size Skew。仅 tab=scale 渲染（总量复用通用 size 输入）。
// 端点失焦 snap HL tick；子单数只收 1..100 整数、Skew 最多 2 位小数且 ≤100，由 ticket 输入策略拒收（SIGLA-1127）。结构非法（端点非正 / N<2）只影响 LADDER 摘要 +
// 提交门控（assess 的 invalidScaleRange / invalidScaleOrders），不在此 clamp。
import { View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { useOrderTicketSelection, type PerpMarket } from "@sigla/perps";

import { useOrderFormFieldFocus } from "../../orderFormFocus";
import { OrderNumField } from "../../OrderNumField";
import { usePerpsOrderTicketContext } from "../../PerpsOrderTicketContext";

export function ScaleRangeInput({ market }: { market: PerpMarket }) {
  const { t } = useLingui();
  const ticket = usePerpsOrderTicketContext();
  const startRef = useOrderFormFieldFocus("scaleStartPrice");
  const endRef = useOrderFormFieldFocus("scaleEndPrice");
  const ordersRef = useOrderFormFieldFocus("scaleOrders");
  const skewRef = useOrderFormFieldFocus("scaleSizeSkew");
  const fields = useOrderTicketSelection(ticket, (view) => ({
    scaleEndPrice: view.fields.scaleEndPrice,
    scaleSizeSkew: view.fields.scaleSizeSkew,
    scaleStartPrice: view.fields.scaleStartPrice,
    scaleTotalOrders: view.fields.scaleTotalOrders,
    side: view.fields.side,
  }));
  const {
    scaleStartPrice: startPrice,
    scaleEndPrice: endPrice,
    scaleTotalOrders: totalOrders,
    scaleSizeSkew: sizeSkew,
    side,
  } = fields;

  const startInvalid = startPrice !== "" && !market.isValidPriceTick(startPrice);
  const endInvalid = endPrice !== "" && !market.isValidPriceTick(endPrice);

  return (
    <View className="gap-1.5">
      <View className="flex-row gap-1.5">
        <OrderNumField
          className="flex-1"
          testID="scale-start-price-input"
          label={t`Start Price`}
          value={startPrice}
          onChange={(v) =>
            ticket.dispatch({ type: "editScaleLadder", patch: { scaleStartPrice: v } })
          }
          kind="price"
          market={market}
          // 端点与每条腿同向提交（`computeScaleLadder` 的 `roundToValidTick(raw, input.side)`）。
          side={side}
          invalid={startInvalid}
          inputRef={startRef}
        />
        <OrderNumField
          className="flex-1"
          testID="scale-end-price-input"
          label={t`End Price`}
          value={endPrice}
          onChange={(v) =>
            ticket.dispatch({ type: "editScaleLadder", patch: { scaleEndPrice: v } })
          }
          kind="price"
          market={market}
          side={side}
          invalid={endInvalid}
          inputRef={endRef}
        />
      </View>
      <View className="flex-row gap-1.5">
        <OrderNumField
          className="flex-1"
          testID="scale-total-orders-input"
          label={t`Total Orders`}
          value={totalOrders}
          onChange={(v) =>
            ticket.dispatch({ type: "editScaleLadder", patch: { scaleTotalOrders: v } })
          }
          kind="integer"
          inputRef={ordersRef}
        />
        <OrderNumField
          className="flex-1"
          testID="scale-size-skew-input"
          label={t`Size Skew`}
          value={sizeSkew}
          onChange={(v) =>
            ticket.dispatch({ type: "editScaleLadder", patch: { scaleSizeSkew: v } })
          }
          kind="decimal"
          inputRef={skewRef}
        />
      </View>
    </View>
  );
}
