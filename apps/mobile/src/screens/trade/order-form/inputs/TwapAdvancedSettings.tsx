import { View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import {
  useOrderTicketSelection,
  type OrderDraftIssue,
  type OrderDraftIssueField,
  type OrderSide,
  type PerpMarket,
} from "@sigla/perps";
import type { OrderEntryMode } from "@sigla/trade-settings";

import { FieldError } from "../../../../ui";
import { CheckRow } from "../../CheckRow";
import { useOrderFormFieldFocus } from "../../orderFormFocus";
import { OrderNumField } from "../../OrderNumField";
import { usePerpsOrderTicketContext } from "../../PerpsOrderTicketContext";

interface TwapAdvancedSettingsProps {
  readonly market: PerpMarket;
  readonly entryMode: OrderEntryMode;
  readonly side: OrderSide;
  /** 逐侧字段反馈（已经过提交尝试门控）。 */
  readonly buyFeedback: ReadonlyMap<OrderDraftIssueField, OrderDraftIssue>;
  readonly sellFeedback: ReadonlyMap<OrderDraftIssueField, OrderDraftIssue>;
}

export function TwapAdvancedSettings({
  market,
  entryMode,
  side,
  buyFeedback,
  sellFeedback,
}: TwapAdvancedSettingsProps) {
  const { t } = useLingui();
  const ticket = usePerpsOrderTicketContext();
  const twapTriggerRef = useOrderFormFieldFocus("twapTriggerPrice");
  const twapMaxRef = useOrderFormFieldFocus("twapMaxPrice");
  const twapMinRef = useOrderFormFieldFocus("twapMinPrice");
  const fields = useOrderTicketSelection(ticket, (view) => ({
    twapAdvancedEnabled: view.fields.twapAdvancedEnabled,
    twapMaxPrice: view.fields.twapMaxPrice,
    twapMinPrice: view.fields.twapMinPrice,
    twapTriggerPrice: view.fields.twapTriggerPrice,
    twapTriggerRelation: view.fields.twapTriggerRelation,
  }));
  const { twapAdvancedEnabled: enabled, twapTriggerPrice: triggerPrice } = fields;
  const { twapMaxPrice: maxPrice, twapMinPrice: minPrice } = fields;
  const { twapTriggerRelation: triggerRelation } = fields;
  const triggerLabel =
    triggerRelation === "above"
      ? t`Trigger Price (Above)`
      : triggerRelation === "below"
        ? t`Trigger Price (Below)`
        : t`Trigger Price`;
  const invalidTrigger =
    buyFeedback.has("twapTriggerPrice") || sellFeedback.has("twapTriggerPrice");
  // 边界字段跟随下单入口模式（镜像 web TwapAdvancedSettings）：single-submit 只留与当前草稿 side
  // 相关的那一条（buy=Max / sell=Min），另一侧的裁决连同错误文案一起不外溢——纯显示分叉，
  // 提交载荷仍由 resolveTwapAdvanced 按 side 自行坍缩。
  const showMax = entryMode === "dual-submit" || side === "buy";
  const showMin = entryMode === "dual-submit" || side === "sell";
  const invalidMaxPrice = showMax && buyFeedback.has("twapMaxPrice");
  const invalidMinPrice = showMin && sellFeedback.has("twapMinPrice");

  return (
    <View className="gap-1.5">
      <CheckRow
        testID="twap-advanced-toggle"
        on={enabled}
        label={t`Advanced Settings`}
        onToggle={() => ticket.dispatch({ type: "toggleTwapAdvanced", enabled: !enabled })}
      />

      {enabled && (
        <View className="gap-1.5">
          <OrderNumField
            label={triggerLabel}
            value={triggerPrice}
            onChange={(value) =>
              ticket.dispatch({ type: "editTwapBounds", patch: { twapTriggerPrice: value } })
            }
            kind="price"
            market={market}
            // 三个边界价都随母单方向提交（`resolveTwapAdvanced` 的 `roundToValidTick(…, draft.side)`）⇒
            // 回填走同一道「协议量化」门、同取 side（ADR-0134 决策 1）。
            side={side}
            invalid={invalidTrigger}
            testID="twap-trigger-price"
            inputRef={twapTriggerRef}
          />
          <View className="flex-row gap-1.5">
            {showMax && (
              <OrderNumField
                className="flex-1"
                label={t`Max Price`}
                value={maxPrice}
                onChange={(value) =>
                  ticket.dispatch({ type: "editTwapBounds", patch: { twapMaxPrice: value } })
                }
                kind="price"
                market={market}
                side={side}
                invalid={invalidMaxPrice}
                testID="twap-max-price"
                inputRef={twapMaxRef}
              />
            )}
            {showMin && (
              <OrderNumField
                className="flex-1"
                label={t`Min Price`}
                value={minPrice}
                onChange={(value) =>
                  ticket.dispatch({ type: "editTwapBounds", patch: { twapMinPrice: value } })
                }
                kind="price"
                market={market}
                side={side}
                invalid={invalidMinPrice}
                testID="twap-min-price"
                inputRef={twapMinRef}
              />
            )}
          </View>
          {invalidTrigger && (
            <FieldError testID="twap-trigger-price-error" size="sm">
              <Trans>Enter a valid TWAP trigger price</Trans>
            </FieldError>
          )}
          {(invalidMaxPrice || invalidMinPrice) && (
            <FieldError testID="twap-price-bound-error" size="sm">
              <Trans>Enter a valid TWAP price bound</Trans>
            </FieldError>
          )}
        </View>
      )}
    </View>
  );
}
