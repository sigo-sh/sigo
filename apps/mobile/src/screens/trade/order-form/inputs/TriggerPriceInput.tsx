// 条件单触发价输入（标记价基准）+ 方向提示。仅 4 个 trigger tab（止损/止盈 × 限价/市价）渲染。
// 方向规则（stop 追势 / take 逆势）由 controller issue 发布；这里仅翻译修正要求。
import { View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { useOrderTicketSelection, type PerpMarket } from "@sigla/perps";

import { FieldError } from "../../../../ui";
import { useOrderFormFieldFocus } from "../../orderFormFocus";
import { OrderNumField } from "../../OrderNumField";
import { usePerpsOrderTicketContext } from "../../PerpsOrderTicketContext";

export function TriggerPriceInput({ market }: { market: PerpMarket }) {
  const { t, i18n } = useLingui();
  const ticket = usePerpsOrderTicketContext();
  const triggerInputRef = useOrderFormFieldFocus("triggerPrice");
  const fields = useOrderTicketSelection(ticket, (view) => ({
    side: view.fields.side,
    triggerPrice: view.fields.triggerPrice,
  }));
  const buy = useOrderTicketSelection(ticket, (view) => view.buy);
  const sell = useOrderTicketSelection(ticket, (view) => view.sell);
  const { side, triggerPrice } = fields;
  const verdict = side === "buy" ? buy : sell;
  // 字段反馈已经过提交尝试门控：空触发价尝试前不红，点过下单后才亮。
  const triggerIssue = verdict.feedback.get("triggerPrice");

  const triggerInvalid =
    triggerIssue?.code === "missingTrigger" || triggerIssue?.code === "invalidTrigger";
  const dirBad = triggerIssue?.code === "invalidTriggerDirection";

  // requirement 已由 controller 从 tab × side 坍缩；壳只映射为 above / below 文案。
  const requirement = triggerIssue?.params?.["requirement"];
  const wantAbove = requirement === "stopBuyAboveMark" || requirement === "takeSellAboveMark";
  const orderSide = side === "buy" ? t`buy` : t`sell`;
  const relation = wantAbove ? t`above` : t`below`;

  return (
    <View className="gap-1">
      <OrderNumField
        testID="order-trigger-price-input"
        label={t`Trigger price`}
        value={triggerPrice}
        onChange={(v) => ticket.dispatch({ type: "enterTriggerPrice", value: v })}
        kind="price"
        market={market}
        // 触发价与父单同向提交（`OrderSubmission` 的 `roundToValidTick(draft.triggerPrice, draft.side)`）。
        side={side}
        invalid={triggerInvalid || dirBad}
        inputRef={triggerInputRef}
      />
      {dirBad && (
        <FieldError size="sm" className="mx-1">
          {i18n._(
            msg({
              message: `For a ${ph({ orderSide })} order, the trigger price must be ${ph({ relation })} the mark price`,
            }),
          )}
        </FieldError>
      )}
    </View>
  );
}
