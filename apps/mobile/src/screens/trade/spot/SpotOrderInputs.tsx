// 现货下单输入段（SIGLA-594 / ADR-0117）—— 价格 + 数量 + 百分比滑杆，呈现件与 perps 同一份。
//
// 价格位按订单类型分档：
//   limit  → `TicketPriceField`（失焦规整到合法 tick + `Best` 同侧最优价；± 步进已下岗，ADR-0136 决策 5）
//   market / scale / twap / chase → 本段不出价格位（市价不占假框；后三档专属字段由 `SpotOrderDetails` 摊开）
// 数量位恒在，单位键两档 base coin / 计价币（无 Margin 档——现货无保证金）。
import { View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { useSpotOrderTicketSelection, type SpotMarket } from "@sigla/spot";

import { Field, PercentSlider, Sheet, useSheet } from "../../../ui";
import { InputRejectionAnnouncer } from "../InputRejectionAnnouncer";
import { useOrderFormFieldFocus } from "../orderFormFocus";
import { useSizeFieldDisplay } from "../sizeFieldDisplay";
import { quoteLotValidator } from "../sizeLotGate";
import {
  useSpotOrderTicketContext,
  useSpotOrderTicketInteractionIdentity,
} from "../spotOrderTicketContext";
import { TicketPriceField } from "../TicketPriceField";
import { TicketUnitButton } from "../TicketUnitButton";
import { useCancelSheetOnIdentityChange } from "../useCancelSheetOnIdentityChange";
import { useSizeInputGate } from "../useSizeInputGate";
import { SpotOrderUnitSheet } from "./SpotOrderUnitSheet";

export function SpotOrderInputs({ market }: { readonly market: SpotMarket }) {
  return (
    <View className="gap-2">
      <SpotPriceInput market={market} />
      <SpotQuantityInput market={market} />
    </View>
  );
}

function SpotPriceInput({ market }: { readonly market: SpotMarket }) {
  const { i18n } = useLingui();
  const ticket = useSpotOrderTicketContext();
  const { price, orderType, side, bbo } = useSpotOrderTicketSelection(ticket, ({ fields }) => ({
    price: fields.price,
    orderType: fields.orderType,
    side: fields.side,
    bbo: fields.bbo,
  }));
  // 两处回填都走「协议量化」门并按草稿 side 取方向——回填值会被原样提交回去，用户看到的和签掉的
  // 必须是同一个数（ADR-0134 决策 1；提交侧见 `SpotOrderAssessment`）。
  //
  // ⚠️ 换代前这里另有一个屏内 `normalizePrice`，带 `isValidPriceTick` 前置守卫，等于「只规整本来
  // 就合法的价」= 对手打的非法价原地不动。± 下岗后失焦规整是唯一的框内量化入口（ADR-0136 决策 5），
  // 那个守卫必须撤；连同守卫一起，整段挪进 `TicketPriceField`，与 perps 共用一份。
  //
  // 同侧最优价：买单挂 best bid、卖单挂 best ask（与 perps 同一颗键、同一语义）。
  const bestPrice = side === "buy" ? bbo?.bid : bbo?.ask;
  const onBest = () => {
    if (bestPrice === undefined) return;
    ticket.dispatch({ type: "enterPrice", value: market.roundToValidTick(bestPrice, side) });
  };

  if (orderType !== "limit") return null;
  return (
    <TicketPriceField
      testID="spot-price-input"
      bestTestID="spot-best-price"
      label={i18n._(msg({ message: `Price (${ph({ quote: market.quoteDisplayName })})` }))}
      accessibilityLabel={i18n._(
        msg({ message: `Spot limit price in ${ph({ quote: market.quoteDisplayName })}` }),
      )}
      value={price}
      // 字符清洗与键入期闸都在 `TicketPriceField` 内部（与 perps 侧同一件），本层只转发。
      onChangeText={(value) => ticket.dispatch({ type: "enterPrice", value })}
      market={market}
      side={side}
      onBest={onBest}
      bestDisabled={bestPrice === undefined}
    />
  );
}

function SpotQuantityInput({ market }: { readonly market: SpotMarket }) {
  const { i18n, t } = useLingui();
  const ticket = useSpotOrderTicketContext();
  // 数量单位 sheet 归本输入（ADR-0233）：切单位要连带退出本框的百分比展示态，两者同处一个子树。
  const unitSheet = useSheet();
  const interactionIdentity = useSpotOrderTicketInteractionIdentity();
  useCancelSheetOnIdentityChange(unitSheet, interactionIdentity);
  const { sizeInput, valueInput, sizeRatio, orderBasis, sizePresetDisabled } =
    useSpotOrderTicketSelection(ticket, ({ fields }) => ({
      sizeInput: fields.sizeInput,
      valueInput: fields.valueInput,
      sizeRatio: fields.sizeRatio,
      orderBasis: fields.orderBasis,
      sizePresetDisabled: fields.sizePresetDisabled,
    }));
  const unitLabel = orderBasis === "size" ? market.baseDisplayName : market.quoteDisplayName;
  // 拖滑块后 Size 框改印百分比、label 切 `Size (%)`（SIGLA-819 照 SIGLA-818 与永续对齐）。
  // 显示口径是和类型（SIGLA-818），住区块根，现货挂自己一份 Provider（`SpotOrderTicketProvider`）。
  const sizeFieldDisplay = useSizeFieldDisplay();
  const showsRatio = sizeFieldDisplay.display.kind === "ratio";
  const applySizeRatio = (ratio: number) => {
    const outcome = ticket.dispatch({ type: "applySizeRatio", ratio });
    const accepted = outcome.status === "accepted" && outcome.changed;
    if (accepted) sizeFieldDisplay.showRatio();
    return accepted;
  };
  // 聚焦正印着 `35%` 的框 ⇒ 清空 + 滑块归零（与永续同一条判据）；数量态聚焦不清空。
  const exitRatioDisplay = () => {
    if (!showsRatio) return;
    sizeFieldDisplay.exitRatio();
    ticket.dispatch({ type: "enterSize", value: "" });
  };
  // 键入期闸两档都罩，精度源按档位切换：base coin 档走 market 的 szDecimals（协议规则），
  // 计价币档走 quoteLotValidator（固定 2dp，UI 一致性选择非协议规则）。百分比态不罩——那不是数量。
  const sizeInputRef = useOrderFormFieldFocus("size");
  const sizeGate = useSizeInputGate({
    value: orderBasis === "size" ? sizeInput : valueInput,
    lotValidator: orderBasis === "size" ? market : quoteLotValidator,
    enabled: sizeFieldDisplay.display.kind === "amount",
    onAccept: (value) => void ticket.dispatch({ type: "enterSize", value }),
  });
  return (
    <View className="gap-1">
      <Field
        size="ticket"
        testID="spot-size-input"
        label={showsRatio ? t`Size (%)` : t`Size`}
        accessibilityLabel={
          showsRatio
            ? t`Size percent`
            : i18n._(msg({ message: `Spot order size in ${ph({ unit: unitLabel })}` }))
        }
        value={
          sizeFieldDisplay.display.kind === "ratio"
            ? `${Math.round(sizeFieldDisplay.display.percent)}%`
            : sizeFieldDisplay.display.value
        }
        onChangeText={sizeGate.onChangeText}
        onFocus={exitRatioDisplay}
        inputRef={sizeInputRef}
        selectTextOnFocus
        inputMode="decimal"
        {...(sizeGate.maxLength === undefined ? {} : { maxLength: sizeGate.maxLength })}
        right={
          <TicketUnitButton
            testID="spot-order-size-unit-trigger"
            unitLabel={unitLabel}
            onPress={() => void unitSheet.present()}
          />
        }
      />
      <InputRejectionAnnouncer seq={sizeGate.rejectionSeq} />
      {/* 依赖数据非 fresh 时滑块不响应：onChange 返回 false，原语把视觉回滚到受控值、不发意图。
          禁用态视觉等 SIG-68 出稿，SIG-70 照稿把 `disabled` 加回原语。 */}
      <PercentSlider
        value={sizeRatio}
        interactionIdentity={interactionIdentity}
        onChange={(ratio) => !sizePresetDisabled && applySizeRatio(ratio)}
      />
      <Sheet controller={unitSheet} testID="spot-order-size-unit-native-sheet">
        <SpotOrderUnitSheet
          ticket={ticket}
          market={market}
          exitRatio={sizeFieldDisplay.exitRatio}
          onDone={unitSheet.confirm}
        />
      </Sheet>
    </View>
  );
}
