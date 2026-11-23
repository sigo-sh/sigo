// 现货订单类型专属字段（SIGLA-594 / ADR-0117）—— Scale 区间 / TWAP 时长 + Randomize / Chase 追价。
//
// 与 perps 同形：总量与百分比滑杆走上面的通用数量位，本段只补该类型独有的格。
// 结构非法（端点非正 / N<2 / 时长越界）只影响提交门控（内核的 `invalidScale*` / `invalidTwapDuration`），
// 不在此 clamp——壳不复刻校验。
import { View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";

import { safeBN } from "@sigla/shared-kernel";
import { useSpotOrderTicketSelection, type SpotMarket } from "@sigla/spot";
import { projectChaseBoundaryPreview } from "@sigla/trading-kernel";

import { FieldError } from "../../../ui";
import { ChaseDistanceField } from "../ChaseDistanceField";
import { ChasePriceRow } from "../ChasePriceRow";
import { CheckRow } from "../CheckRow";
import { useOrderFormFieldFocus } from "../orderFormFocus";
import { OrderNumField } from "../OrderNumField";
import { useSpotChaseBoundary, useSpotOrderTicketContext } from "../spotOrderTicketContext";
import { TICKET_DASH } from "../TicketRows";
import { TwapDurationInput } from "../TwapDurationInput";

export function SpotOrderDetails({ market }: { readonly market: SpotMarket }) {
  const ticket = useSpotOrderTicketContext();
  const orderType = useSpotOrderTicketSelection(ticket, ({ fields }) => fields.orderType);
  if (orderType === "scale") return <SpotScaleInputs market={market} />;
  if (orderType === "twap") return <SpotTwapInputs market={market} />;
  if (orderType === "chase") return <SpotChaseInputs market={market} />;
  return null;
}

function SpotScaleInputs({ market }: { readonly market: SpotMarket }) {
  const { t, i18n } = useLingui();
  const ticket = useSpotOrderTicketContext();
  const startRef = useOrderFormFieldFocus("scaleStartPrice");
  const endRef = useOrderFormFieldFocus("scaleEndPrice");
  const ordersRef = useOrderFormFieldFocus("scaleOrders");
  const skewRef = useOrderFormFieldFocus("scaleSizeSkew");
  const fields = useSpotOrderTicketSelection(ticket, ({ fields }) => ({
    startPrice: fields.scaleStartPrice,
    endPrice: fields.scaleEndPrice,
    totalOrders: fields.scaleTotalOrders,
    sizeSkew: fields.scaleSizeSkew,
    side: fields.side,
  }));
  const { startPrice, endPrice, totalOrders, sizeSkew, side } = fields;
  return (
    <View className="gap-1.5">
      <View className="flex-row gap-1.5">
        <OrderNumField
          className="flex-1"
          testID="spot-scale-start-price-input"
          inputRef={startRef}
          label={i18n._(
            msg({ message: `Start price (${ph({ quote: market.quoteDisplayName })})` }),
          )}
          value={startPrice}
          onChange={(value) =>
            ticket.dispatch({ type: "editScaleLadder", patch: { scaleStartPrice: value } })
          }
          kind="price"
          market={market}
          // 端点与每条腿同向提交（`computeSpotScaleLadder` 的 `roundToValidTick(raw, input.side)`）。
          side={side}
          invalid={startPrice !== "" && !market.isValidPriceTick(startPrice)}
        />
        <OrderNumField
          className="flex-1"
          testID="spot-scale-end-price-input"
          inputRef={endRef}
          label={i18n._(msg({ message: `End price (${ph({ quote: market.quoteDisplayName })})` }))}
          value={endPrice}
          onChange={(value) =>
            ticket.dispatch({ type: "editScaleLadder", patch: { scaleEndPrice: value } })
          }
          kind="price"
          market={market}
          side={side}
          invalid={endPrice !== "" && !market.isValidPriceTick(endPrice)}
        />
      </View>
      <View className="flex-row gap-1.5">
        <OrderNumField
          className="flex-1"
          testID="spot-scale-total-orders-input"
          inputRef={ordersRef}
          label={t`Number of sub-orders`}
          value={totalOrders}
          onChange={(value) =>
            ticket.dispatch({ type: "editScaleLadder", patch: { scaleTotalOrders: value } })
          }
          kind="integer"
        />
        <OrderNumField
          className="flex-1"
          testID="spot-scale-size-skew-input"
          inputRef={skewRef}
          label="Size Skew"
          value={sizeSkew}
          onChange={(value) =>
            ticket.dispatch({ type: "editScaleLadder", patch: { scaleSizeSkew: value } })
          }
          kind="decimal"
        />
      </View>
    </View>
  );
}

function SpotTwapInputs({ market }: { readonly market: SpotMarket }) {
  const { t } = useLingui();
  const ticket = useSpotOrderTicketContext();
  const fields = useSpotOrderTicketSelection(ticket, ({ fields }) => ({
    twapRunningDays: fields.twapRunningDays,
    twapRunningHours: fields.twapRunningHours,
    twapRunningMinutes: fields.twapRunningMinutes,
    twapRandomize: fields.twapRandomize,
  }));
  const invalid = useSpotOrderTicketSelection(ticket, (snapshot) =>
    snapshot[snapshot.fields.side].feedback.has("twapDuration"),
  );
  const { twapRandomize: randomize, ...duration } = fields;
  // 时长组件与 Randomize 行都与 perps 同一件（`TwapDurationInput` / `CheckRow` + 同一条文案）。
  // 摘要区照 SIGLA-813 稿不加 TWAP 摘要行（与 perps 同形）。
  return (
    <>
      <TwapDurationInput
        value={duration}
        onChange={(patch) => ticket.dispatch({ type: "editTwapSchedule", patch })}
        onCarry={() => ticket.dispatch({ type: "carryTwapRunningTime" })}
        invalid={invalid}
      />
      <CheckRow
        testID="spot-twap-randomize"
        on={randomize}
        // 随机化的是**子单大小**（官方：±20% of the original trade size），不是子单时间。
        label={t`Randomize sub-order size`}
        onToggle={() =>
          ticket.dispatch({ type: "editTwapSchedule", patch: { twapRandomize: !randomize } })
        }
      />
      <SpotTwapAdvanced market={market} />
    </>
  );
}

/** TWAP Advanced Settings：与 perps 同形（Trigger + Buy=Max / Sell=Min），规则与校验归 kernel。 */
function SpotTwapAdvanced({ market }: { readonly market: SpotMarket }) {
  const { t } = useLingui();
  const ticket = useSpotOrderTicketContext();
  const twapTriggerRef = useOrderFormFieldFocus("twapTriggerPrice");
  const twapMaxRef = useOrderFormFieldFocus("twapMaxPrice");
  const twapMinRef = useOrderFormFieldFocus("twapMinPrice");
  const fields = useSpotOrderTicketSelection(ticket, ({ fields }) => ({
    side: fields.side,
    enabled: fields.twapAdvancedEnabled,
    triggerPrice: fields.twapTriggerPrice,
    maxPrice: fields.twapMaxPrice,
    minPrice: fields.twapMinPrice,
  }));
  const { side, enabled, triggerPrice, maxPrice, minPrice } = fields;
  const feedback = useSpotOrderTicketSelection(ticket, (snapshot) => ({
    trigger: snapshot[snapshot.fields.side].feedback.has("twapTriggerPrice"),
    bound:
      snapshot[snapshot.fields.side].feedback.has("twapMaxPrice") ||
      snapshot[snapshot.fields.side].feedback.has("twapMinPrice"),
  }));
  // 现货一次只亮一侧：Buy=Max / Sell=Min。
  const showMax = side === "buy";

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
            label={t`Trigger Price`}
            value={triggerPrice}
            onChange={(value) =>
              ticket.dispatch({ type: "editTwapBounds", patch: { twapTriggerPrice: value } })
            }
            kind="price"
            market={market}
            // 三个边界价都随母单方向提交 ⇒ 回填走同一道「协议量化」门、同取 side（ADR-0134 决策 1）。
            side={side}
            invalid={feedback.trigger}
            testID="twap-trigger-price"
            inputRef={twapTriggerRef}
          />
          {showMax ? (
            <OrderNumField
              label={t`Max Price`}
              value={maxPrice}
              onChange={(value) =>
                ticket.dispatch({ type: "editTwapBounds", patch: { twapMaxPrice: value } })
              }
              kind="price"
              market={market}
              side={side}
              invalid={feedback.bound}
              testID="twap-max-price"
              inputRef={twapMaxRef}
            />
          ) : (
            <OrderNumField
              label={t`Min Price`}
              value={minPrice}
              onChange={(value) =>
                ticket.dispatch({ type: "editTwapBounds", patch: { twapMinPrice: value } })
              }
              kind="price"
              market={market}
              side={side}
              invalid={feedback.bound}
              testID="twap-min-price"
              inputRef={twapMinRef}
            />
          )}
          {feedback.trigger && (
            <FieldError testID="twap-trigger-price-error" size="sm">
              <Trans>Enter a valid TWAP trigger price</Trans>
            </FieldError>
          )}
          {feedback.bound && (
            <FieldError testID="twap-price-bound-error" size="sm">
              <Trans>Enter a valid TWAP price bound</Trans>
            </FieldError>
          )}
        </View>
      )}
    </View>
  );
}

function SpotChaseInputs({ market }: { readonly market: SpotMarket }) {
  const ticket = useSpotOrderTicketContext();
  const chaseBoundary = useSpotChaseBoundary();
  const fields = useSpotOrderTicketSelection(ticket, ({ fields }) => ({
    side: fields.side,
    chasePrice: fields.chasePrice,
    boundaryPrice: fields.chaseBoundaryPrice,
  }));
  // 边界方向语义归共享内核（`projectChaseBoundaryPreview`），壳不按 side 自行派生。
  const preview = projectChaseBoundaryPreview(fields.side, fields.boundaryPrice);
  // 首腿价与边界价都已在内核按 side 量化过（`ChaseRunner` / `resolveChaseBoundary` 的
  // `roundToValidTick`），到壳里恒是合法 tick ⇒ 镜像门在其上逐位恒等，只负责补尾零 / 千分位。
  return (
    <>
      <ChasePriceRow
        testID="spot-chase-price-display"
        price={
          fields.chasePrice === ""
            ? TICKET_DASH
            : market.formatOfficialPriceFormattedForDisplay(fields.chasePrice, fields.chasePrice)
        }
      />
      <ChaseDistanceField
        testIDPrefix="spot-chase-distance"
        controller={chaseBoundary}
        preview={
          preview === null
            ? null
            : {
                label: preview.label,
                price: market.formatOfficialPriceFormatted(safeBN(preview.boundaryPrice)),
              }
        }
      />
    </>
  );
}
