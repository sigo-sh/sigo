// 数量输入只订阅草稿数量、单位与可用比例。
import { useLingui } from "@lingui/react/macro";

import type { PerpMarket } from "@sigla/perps";

import { Field, PercentSlider, Sheet, useSheet } from "../../../ui";
import { InputRejectionAnnouncer } from "../InputRejectionAnnouncer";
import { useOrderFormFieldFocus } from "../orderFormFocus";
import {
  usePerpsOrderFields,
  usePerpsOrderTicketContext,
  usePerpsOrderTicketInteractionIdentity,
} from "../PerpsOrderTicketContext";
import { useSizeFieldDisplay } from "../sizeFieldDisplay";
import { quoteLotValidator } from "../sizeLotGate";
import { TicketUnitButton } from "../TicketUnitButton";
import { useCancelSheetOnIdentityChange } from "../useCancelSheetOnIdentityChange";
import { useSizeInputGate } from "../useSizeInputGate";
import { OrderUnitSheet } from "./settings/OrderUnitSheet";

export function PerpsQuantityInput({ market }: { market: PerpMarket }) {
  const { t } = useLingui();
  const ticket = usePerpsOrderTicketContext();
  const interactionIdentity = usePerpsOrderTicketInteractionIdentity();
  // 数量单位 sheet 归本输入（ADR-0233）：切单位要连带退出本框的百分比展示态，两者同处一个子树。
  const unitSheet = useSheet();
  useCancelSheetOnIdentityChange(unitSheet, interactionIdentity);
  const draft = usePerpsOrderFields([
    "orderBasis",
    "sizeInput",
    "valueInput",
    "marginInput",
    "sizePresetDisabled",
    "sizeRatio",
  ]);
  // 拖滑块后 Qty 框改印百分比（SIGLA-805 照稿：`0%` 小框已撤，百分比的落点就是这个框）。
  // 显示口径是和类型（SIGLA-818），住区块根——按钮副标要据它把 `≈` 那格换成 base 数量。
  const sizeFieldDisplay = useSizeFieldDisplay();
  const showsRatio = sizeFieldDisplay.display.kind === "ratio";
  const basis = draft.orderBasis;
  const unitLabel = basis === "size" ? market.coin : "USDC";
  const qtyValue =
    basis === "size" ? draft.sizeInput : basis === "value" ? draft.valueInput : draft.marginInput;
  const sizeRatio = draft.sizeRatio;
  const applySizeRatio = (ratio: number) => {
    const outcome = ticket.dispatch({ type: "applySizeRatio", ratio });
    const accepted = outcome.status === "accepted" && outcome.changed;
    if (accepted) sizeFieldDisplay.showRatio();
    return accepted;
  };
  // 聚焦正印着 `35%` 的框 ⇒ 清空 + 滑块归零（同稿、同 Binance/OKX）：百分比不是能逐字符编辑的东西，
  // 留着只会逼用户先全选删一遍。数量态聚焦**不清**——那是在改已有数量，清掉是倒忙。
  const exitRatioDisplay = () => {
    if (!showsRatio) return;
    sizeFieldDisplay.exitRatio();
    // 滑块位置随草稿派生（`sizeRatio`），清掉当前档的输入即回到 0，不另外发一条归零意图。
    ticket.dispatch({ type: "enterSize", value: "" });
  };
  // 键入期闸三档都罩，精度源按档位切换：base coin 档走 market 的 szDecimals（协议规则），
  // USDC / Margin 档走 quoteLotValidator（固定 2dp，UI 一致性选择非协议规则）。只有百分比态
  // （框里印 `35%`）不罩——那不是数量。
  const sizeInputRef = useOrderFormFieldFocus("size");
  const sizeGate = useSizeInputGate({
    value: qtyValue,
    lotValidator: basis === "size" ? market : quoteLotValidator,
    enabled: sizeFieldDisplay.display.kind === "amount",
    onAccept: (value) => void ticket.dispatch({ type: "enterSize", value }),
  });
  return (
    <>
      {/* 数量 + 单位（单位键与现货同一份，SIGLA-594；框本身是票据档盒式原语，ADR-0136 决策 5） */}
      <Field
        size="ticket"
        testID="order-size-input"
        // 非百分比态右侧 TicketUnitButton 已带单位，label 不再重复；百分比态
        // 括号单位按大佬要求去掉，label 统一裸 `Qty`——Margin 档例外：右侧
        // unit 位置显示的是结算币种 USDC，不再是"Margin"字样，故 label 改挑
        // 起来显示 `Margin`，避免这个语义丢失。
        label={basis === "margin" ? t`Margin` : t`Qty`}
        accessibilityLabel={showsRatio ? t`Size percent` : t`Size`}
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
            testID="order-size-unit-trigger"
            unitLabel={unitLabel}
            onPress={() => void unitSheet.present()}
          />
        }
      />
      <InputRejectionAnnouncer seq={sizeGate.rejectionSeq} />

      {/* 🔴 滑块恒中性色，**不跟买卖方向**（稿 `color={T.sliderFill}` = `var(--foreground)`）：
          方向由上方 SideToggle 与下单按钮表达，滑块再染一遍是第三处重复。 */}
      {/* 依赖数据非 fresh 时滑块不响应：onChange 返回 false，原语把视觉回滚到受控值、不发意图。
          禁用态视觉等 SIG-68 出稿，SIG-70 照稿把 `disabled` 加回原语。 */}
      <PercentSlider
        value={sizeRatio}
        interactionIdentity={interactionIdentity}
        onChange={(ratio) => !draft.sizePresetDisabled && applySizeRatio(ratio)}
      />
      <Sheet controller={unitSheet} testID="order-size-unit-native-sheet">
        <OrderUnitSheet
          ticket={ticket}
          market={market}
          exitRatio={sizeFieldDisplay.exitRatio}
          onDone={unitSheet.confirm}
        />
      </Sheet>
    </>
  );
}
