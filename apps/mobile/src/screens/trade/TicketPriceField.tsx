// 价格输入行（SIGLA-594 / ADR-0117，形态换代 ADR-0136 决策 5）—— perps 与 spot 共用的**纯呈现件**：
// 浮动 label 盒式框（票据档 48 / 圆角 12）+ 框外 `Best` 键。键与框同一外框，不走胶囊按钮。
//
// ± 步进已下岗（新稿零 `Stepper`）；它腾出的那个「框内量化入口」由**失焦规整**补上，且挂钩就在
// 本件内部——ADR-0136 决策 5 留下本件的两条理由之一正是它。`market` / `side` 收必填：漏接是编译
// 错误而不是静默不规整（同 `OrderNumField` 的价格档，ADR-0134 决策 2「用类型系统当闸」）。
//
// 🔴 框下**不再有**精度提示行（SIGLA-767 被 SIGLA-807 推翻，ADR-0140 决策 3）：常驻提示占用
// 32pt 稀缺竖向空间且内容恒定，改为零可见反馈——键入期闸打不进非法值，比印一句永不变的说明句更直接。
//
// 🔒 **键入期闸挂在本件内部，与 `OrderNumField` 价格档同形**（两档：`maxLength` 的 native 同步闸
// ＋ `acceptsPriceInput` 的 JS 兜底闸）。换代前本件没有闸、把非法值原样捅进内核 reducer，靠
// `invalidPricePrecision` 拒绝 + `OrderForm` 一行红字收场，设备实测两个后果：非法字符**肉眼可见
// ~167ms**（RN 受控框的「渲染 → 回退」一跳，`TextInput.js` 的 `lastNativeText !== props.value`），
// 且红字**永不消失**（`PerpsOrderTicketContext` 只在同 field 再来一次非拒绝 dispatch 时才清，
// 用户被拒后不再打字就一直挂着）。两个后果同一个根因：闸不在框上。
// 拒绝时零可见反馈，读屏走 `InputRejectionAnnouncer`。
//
// `Best` 的语义（同侧最优价：buy → best bid、sell → best ask）由绑定层裁决后喂进 `onBest`，
// 本组件只负责把键画出来并在无 BBO 时置灰。
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Trans } from "@lingui/react/macro";

import { Field, RAD } from "../../ui";
import { acceptsRawEdit, onlyDecimal } from "./input-gate/numericInputGate";
import {
  priceInputMaxLength,
  quantizePriceOnBlur,
  type TickQuantizer,
} from "./input-gate/priceTickQuantizer";
import { InputRejectionAnnouncer } from "./InputRejectionAnnouncer";
import { useOrderFormFieldFocus } from "./orderFormFocus";

// 与 `Field` 票据档同一外框（`FIELD_METRICS.ticket`：高 48 / `RAD.xl`）。
// 不走 `Button`：按钮档一律胶囊（圆角 = 高 / 2），挨着输入框会更圆。
const TICKET_FRAME = { height: 48, radius: RAD.xl } as const;

export function TicketPriceField({
  label,
  value,
  onChangeText,
  market,
  side,
  onBest,
  bestDisabled = false,
  accessibilityLabel,
  testID,
  bestTestID,
}: {
  /** 浮动 label 文案（收 `string`，调用方用 t`` —— 它默认兼任读屏可访问名，ADR-0136 决策 6）。 */
  readonly label: string;
  readonly value: string;
  readonly onChangeText: (value: string) => void;
  /** 协议量化门的宿主（perps / spot 的 market 各自满足）。 */
  readonly market: TickQuantizer;
  /** 量化方向——必须与该字段提交时用的 side 同源。 */
  readonly side: "buy" | "sell";
  readonly onBest: () => void;
  readonly bestDisabled?: boolean;
  /** 仅在读屏可读名 ≠ 可见 label 时传。 */
  readonly accessibilityLabel?: string;
  readonly testID: string;
  readonly bestTestID: string;
}) {
  const [rejectionSeq, setRejectionSeq] = useState(0);
  const inputRef = useOrderFormFieldFocus("price");

  const onBlur = () => {
    const snapped = quantizePriceOnBlur(value, market, side);
    if (snapped !== undefined) onChangeText(snapped);
  };

  // 闸 ①（native 同步）：已到位数上限时按键在 native 层就被吞，不走「渲染 → 拒绝 → 回退」。
  const maxLength = priceInputMaxLength(value, market);

  // 闸 ②（JS 兜底）：粘贴 / 中间插入这类绕开长度上限的路径仍要拦——非法 tick 不往上抛。
  const handleChangeText = (raw: string) => {
    const sanitized = onlyDecimal(raw);
    // 多字符插入夹杂非数字字符 ⇒ 整块拒收（SIGLA-1116），与非法 tick 同走拒收通道。
    if (!acceptsRawEdit(value, raw) || !market.acceptsPriceInput(sanitized)) {
      // 这次 setState 同时兼两件事：播报计数 ＋ 逼一次重渲染。`value` 没变、React 不重渲的话，
      // RN 的 `useLayoutEffect` 回写就不会跑，用户敲进去的字符会一直留在 native 框里。
      setRejectionSeq((seq) => seq + 1);
      return;
    }
    onChangeText(sanitized);
  };

  return (
    <View className="flex-row items-center gap-1.5">
      <Field
        size="ticket"
        className="flex-1"
        testID={testID}
        label={label}
        {...(accessibilityLabel === undefined ? {} : { accessibilityLabel })}
        value={value}
        onChangeText={handleChangeText}
        onBlur={onBlur}
        inputRef={inputRef}
        {...(maxLength === undefined ? {} : { maxLength })}
        inputMode="decimal"
      />
      <Pressable
        testID={bestTestID}
        accessibilityRole="button"
        accessibilityState={{ disabled: bestDisabled }}
        disabled={bestDisabled}
        onPress={onBest}
        className="items-center justify-center bg-fill-2 px-[12px]"
        style={{ height: TICKET_FRAME.height, borderRadius: TICKET_FRAME.radius }}
      >
        <Text
          className={`font-bold text-title ${bestDisabled ? "text-disabled-text" : "text-foreground"}`}
        >
          <Trans context="order-form">Best</Trans>
        </Text>
      </Pressable>
      <InputRejectionAnnouncer seq={rejectionSeq} />
    </View>
  );
}
