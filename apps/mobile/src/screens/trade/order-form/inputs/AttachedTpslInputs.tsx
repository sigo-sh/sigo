// 随入场父单的止盈止损（attached TP/SL，SIGLA-497）—— 勾选 + TP/SL 两腿各「触发价 ｜ 预期 gain/loss」。
//
// 只对 Limit / Market 父单开放（独立条件单是另一条语义路径，由调用方门控）。触发价 ⇄ gain/loss
// 的双向换算、入场参考价、开关与单位偏好全归 ticket（`editTpslLeg` / `setTpslUnit` /
// `toggleAttachedTpsl`，SIGLA-968，与 web TpslSection 同一组 intent），本壳只做原生控件与格式化；
// 与「只减仓」的互斥由 order-ticket reducer 施加。子单最终随父单以 `normalTpsl` 一次提交。
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import BigNumber from "bignumber.js";

import {
  useOrderTicketSelection,
  type PerpMarket,
  type TpslAmountUnit,
  type TpslKind,
} from "@sigla/perps";
import { acceptsTpslAmountInput } from "@sigla/perps/shell";

import { CheckRow } from "../../CheckRow";
import { useOrderFormFieldFocus } from "../../orderFormFocus";
import { OrderNumField } from "../../OrderNumField";
import { usePerpsOrderTicketContext } from "../../PerpsOrderTicketContext";

/**
 * %/$ 只有两档，按一下就换（同 TIF 的单键循环，不为两个值开 sheet）。
 * 面与字照稿 `screen-trade.jsx` `amtField` 的单位键：`chip` 面 + 12/700 前景色（标签仍沿用 `$`，不改文案），
 * 嵌在已填充的金额框里。
 */
function UnitToggle({
  unit,
  onPick,
  testID,
}: {
  unit: TpslAmountUnit;
  onPick: (unit: TpslAmountUnit) => void;
  testID: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityValue={{ text: unit }}
      onPress={() => onPick(unit === "%" ? "$" : "%")}
      className="rounded-sm bg-chip px-[9px] py-1.5"
    >
      <Text className="text-label font-bold leading-none text-foreground">{unit}</Text>
    </Pressable>
  );
}

export function AttachedTpslInputs({ market }: { market: PerpMarket }) {
  const { t } = useLingui();
  const ticket = usePerpsOrderTicketContext();
  // 区块级问题（没填 / 数量太小 …）聚焦第一条腿：TP 触发价同时登记区块级与腿级两个目标。
  const tpInputRef = useOrderFormFieldFocus(["attachedTpsl", "attachedTp"]);
  const slInputRef = useOrderFormFieldFocus("attachedSl");
  const fields = useOrderTicketSelection(ticket, (view) => ({
    side: view.fields.side,
    size: view.fields.size,
    tpsl: view.fields.tpsl,
  }));
  const buy = useOrderTicketSelection(ticket, (view) => view.buy);
  const sell = useOrderTicketSelection(ticket, (view) => view.sell);
  const draft = fields;
  const tpsl = draft.tpsl;

  // «$» 是绝对 USD PnL，没有数量就换算不出触发价 → 禁用金额格并改提示，避免「切到 $ 不动」的困惑。
  const usdNoSize = tpsl.amountUnit === "$" && !new BigNumber(draft.size).gt(0);
  // `placeholder` 槽随浮动 label 换代废除（ADR-0136 决策 1），但「先填数量」不是精度暗示而是**状态**：
  // 框此刻不可编辑，不说清就只剩一个点不动的空框。空且未聚焦时浮动 label 正居中充当占位，
  // 于是把这句话直接当 label 印出来——渲染形态与换代前的 placeholder 逐像素同位。
  const amountLabel = (legLabel: string) => (usdNoSize ? t`Enter size first` : legLabel);
  // 腿本身填错（方向 / tick）由 controller 按腿裁决；这里把红边亮在出错那条腿的触发价上，
  // 具体原因文案走提交尝试的 toast，不在本段重复一遍。两腿都空时内核在提交尝试前不发反馈。
  const verdict = draft.side === "buy" ? buy : sell;
  // 区块级反馈（没填 / 数量太小 / 与只减仓冲突）不指认腿，两个触发价一起亮。
  const blockInvalid = verdict.feedback.has("attachedTpsl");
  const tpInvalid = blockInvalid || verdict.feedback.has("attachedTp");
  const slInvalid = blockInvalid || verdict.feedback.has("attachedSl");

  // TP/SL 子腿是**平仓**腿，方向恒与父单相反（内核同一条规则见 `tpslBinding` 的 `exitSideOf`，
  // 它没有公开门：`arch:order-ticket` 的 ticket/draft 面棘轮只准减不准增，故这里就地取反）。
  // 触发价回填与提交共用「协议量化」门，要的是退出方向而不是 `draft.side`。
  const exitSide = draft.side === "buy" ? "sell" : "buy";

  const onPrice = (kind: TpslKind, value: string) => {
    ticket.dispatch({ type: "editTpslLeg", kind, field: "price", value });
  };
  const onAmount = (kind: TpslKind, value: string) => {
    ticket.dispatch({ type: "editTpslLeg", kind, field: "amount", value });
  };
  // 金额框逐键闸与内核 reducer 同一条谓词，键入期就打不进非法串（免「渲染 → 回退」一跳）。
  const acceptsAmount = (value: string) => acceptsTpslAmountInput(value, tpsl.amountUnit);
  const onUnit = (unit: TpslAmountUnit) => {
    ticket.dispatch({ type: "setTpslUnit", unit });
  };

  return (
    <View className="gap-2">
      <CheckRow
        testID="order-attached-tpsl"
        on={tpsl.enabled}
        label={t`Take Profit / Stop Loss`}
        onToggle={() => {
          ticket.dispatch({ type: "toggleAttachedTpsl", enabled: !tpsl.enabled });
        }}
      />

      {tpsl.enabled && (
        <View className="gap-1.5">
          <View className="flex-row items-stretch gap-1.5">
            <OrderNumField
              className="flex-1"
              testID="order-tp-trigger-input"
              label={t`TP Price`}
              value={tpsl.tpTriggerPrice}
              onChange={(value) => onPrice("tp", value)}
              kind="price"
              market={market}
              side={exitSide}
              invalid={tpInvalid}
              inputRef={tpInputRef}
            />
            <OrderNumField
              className="flex-1"
              testID="order-tp-gain-input"
              label={amountLabel(t`Gain`)}
              value={tpsl.tpGain}
              onChange={(value) => onAmount("tp", value)}
              kind="decimal"
              signed
              acceptsInput={acceptsAmount}
              editable={!usdNoSize}
              trailing={
                <UnitToggle unit={tpsl.amountUnit} onPick={onUnit} testID="order-tp-gain-unit" />
              }
            />
          </View>
          <View className="flex-row items-stretch gap-1.5">
            <OrderNumField
              className="flex-1"
              testID="order-sl-trigger-input"
              label={t`SL Price`}
              value={tpsl.slTriggerPrice}
              onChange={(value) => onPrice("sl", value)}
              kind="price"
              market={market}
              side={exitSide}
              invalid={slInvalid}
              inputRef={slInputRef}
            />
            <OrderNumField
              className="flex-1"
              testID="order-sl-loss-input"
              label={amountLabel(t`Loss`)}
              value={tpsl.slLoss}
              onChange={(value) => onAmount("sl", value)}
              kind="decimal"
              signed
              acceptsInput={acceptsAmount}
              editable={!usdNoSize}
              trailing={
                <UnitToggle unit={tpsl.amountUnit} onPick={onUnit} testID="order-sl-loss-unit" />
              }
            />
          </View>
        </View>
      )}
    </View>
  );
}
