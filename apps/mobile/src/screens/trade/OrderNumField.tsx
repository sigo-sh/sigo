// 下单数字输入小框（boxed labeled）—— 触发价 / Scale 区间 / TWAP 时长等订单类型专属字段共用。
// 形态是票据档浮动 label 盒式框（44 / 圆角 8，ADR-0136 决策 5+7），外框与排版由 `Field`
// 一份实现托管；本件按 `kind` 档位加订单专属的三件事：输入期闸、失焦 snap、读屏播报。
//
// 🔒 输入期闸挂在档位上，不是 21 个消费点各接一遍（ADR-0140 决策 1）：
//   · price   —— 非法键入串当场打不进（`market.acceptsPriceInput`，判据归内核单点）。
//   · decimal —— 只在调用方传了 `decimals` 时罩精度轴；没传（Gain/Loss、Size Skew 这类无协议
//                精度锚点的字段）就维持字符级清洗，不凭空造一个位数上限出来（ADR-0140 决策 2：
//                没有下界/无锚点的轴不进闸）。
//   · integer —— 字符级清洗（`onlyDigits`）本身就是闸，小数点从来进不去。
// 拒绝时**零可见反馈**（ADR-0140 决策 3）：不变色、不弹文案，只在零尺寸节点播报一次
// （`accessibilityLiveRegion="polite"`），读屏用户仍拿到 WCAG 3.3.1 的错误识别。
//
// 价格类字段（kind="price"）失焦另 snap 到 HL tick：那是**回填**路径（Best/mid 预填等），
// 与键入闸是两件事，见 `priceTickQuantizer` 的分工注释。
//
// ⚠️ 与 web 已**不同步**：web 的 NumberField 已下沉到 `@sigla/uikit/ui/number-field`，井改成
// 描边凹井（常驻 border + 聚焦换边色）。逐键清洗规则（onlyDecimal / onlyDigits）仍是 mobile 自己
// 一份；但多字符插入的整块闸已与 web 共用 `@sigla/uikit/lib/number-input`（经 `acceptsRawEdit`，
// SIGLA-1116）。收编另开票，别照这份注释推断 web 长相。
import { useState, type ReactNode, type Ref } from "react";
import type { TextInputInstance } from "react-native";

import { Field } from "../../ui";
import { acceptsRawEdit, onlyDecimal } from "./input-gate/numericInputGate";
import {
  priceInputMaxLength,
  quantizePriceOnBlur,
  type TickQuantizer,
} from "./input-gate/priceTickQuantizer";
import { InputRejectionAnnouncer } from "./InputRejectionAnnouncer";

const onlyDigits = (s: string) => s.replace(/[^0-9]/g, "");

/** 仅保留前导 `-`（后续 `-` 与其它非数字字符清掉）。 */
const onlySignedDecimal = (s: string) => `${s.startsWith("-") ? "-" : ""}${onlyDecimal(s)}`;

/** decimal 档精度闸：`decimals` 未传即不罩（见文件头注释）。 */
function exceedsDecimals(value: string, decimals: number): boolean {
  const dotIndex = value.indexOf(".");
  if (dotIndex === -1) return false;
  if (decimals === 0) return true;
  return value.length - dotIndex - 1 > decimals;
}

interface OrderNumFieldBaseProps {
  label: string;
  value: string;
  onChange: (v: string) => void;
  invalid?: boolean;
  /** 置 false 时只读（如 «$» 单位下还没填数量，换算不出触发价）。 */
  editable?: boolean;
  /** 输入右侧附件（单位切换等）；不参与取值，只贴在同一格内。 */
  trailing?: ReactNode;
  testID?: string;
  inputRef?: Ref<TextInputInstance>;
  onFocus?: () => void;
  /** 失焦回调；价格档在 tick snap 之后调用。 */
  onBlur?: () => void;
  /**
   * 容器透传给 `Field`（flex 分配 / 外边距）。🔴 原语不自带 flex：横排里分宽度由调用方传
   * `flex-1`；纵排不传——`flex: 1` 即 `flexBasis: 0`，在纵向容器里分的是**高度**，框会被压成 0 高、
   * 44 高的外框溢出被下一个兄弟盖住（切到条件单时触发价框被数量框叠住的那个 bug）。
   */
  className?: string;
}

/**
 * kind 分档即判别式：**价格档把 `market` 与 `side` 抬成必填**，漏接是编译错误而不是静默不 snap
 * （ADR-0134 决策 2「用类型系统当闸」；可选参数会把方向决策藏成「每个调用点自己记得传」）。
 */
type OrderNumFieldProps = OrderNumFieldBaseProps &
  (
    | {
        /** 价，键入期闸非法 tick + 失焦 snap 到合法 HL tick。 */
        kind: "price";
        market: TickQuantizer;
        /** 量化方向——必须与该字段提交时用的 side 同源（父单 side / TP-SL 腿的退出方向）。 */
        side: "buy" | "sell";
        decimals?: never;
        signed?: never;
        acceptsInput?: never;
      }
    /** decimal=Gain/Loss/skew 这类无协议精度锚点的小数；integer=子单数/时长——都不 snap。 */
    | {
        kind: "decimal";
        /** 该档的小数位上限；不传则只做字符级清洗，不罩精度轴。 */
        decimals?: number;
        /**
         * opt-in：放行前导 `-`（Gain/Loss 反向意图），并换成带 `-` 键的 iOS 键盘
         * （`inputMode="decimal"` 的键盘没有负号键）。其余 decimal 调用方不传 = 语义不变。
         */
        signed?: boolean;
        /** 逐键接纳谓词（内核同源，如 `acceptsTpslAmountInput`）；不过则回退原值。 */
        acceptsInput?: (value: string) => boolean;
        market?: never;
        side?: never;
      }
    | {
        kind: "integer";
        market?: never;
        side?: never;
        decimals?: never;
        signed?: never;
        acceptsInput?: never;
      }
  );

export function OrderNumField({
  label,
  value,
  onChange,
  kind,
  market,
  side,
  decimals,
  signed = false,
  acceptsInput,
  invalid = false,
  editable = true,
  trailing,
  testID,
  inputRef,
  onFocus,
  onBlur: onBlurProp,
  className,
}: OrderNumFieldProps) {
  const [rejectionSeq, setRejectionSeq] = useState(0);
  const sanitize = kind === "integer" ? onlyDigits : signed ? onlySignedDecimal : onlyDecimal;

  const handleChangeText = (raw: string) => {
    // 多字符插入（粘贴等）夹杂非数字字符 ⇒ 整块拒收，不剥字符提取数字（SIGLA-1116）。
    if (!acceptsRawEdit(value, raw, { integerOnly: kind === "integer", allowNegative: signed })) {
      setRejectionSeq((seq) => seq + 1);
      onChange(value);
      return;
    }
    const sanitized = sanitize(raw);
    let accepted = sanitized;
    if (kind === "price" && !market.acceptsPriceInput(sanitized)) accepted = value;
    if (kind === "decimal" && decimals !== undefined && exceedsDecimals(sanitized, decimals)) {
      accepted = value;
    }
    if (acceptsInput !== undefined && !acceptsInput(sanitized)) accepted = value;
    if (accepted === value && raw !== value) setRejectionSeq((seq) => seq + 1);
    onChange(accepted);
  };

  // 键入期闸的 native 同步档（价格档专有）：已到位数上限时按键在 native 层就被吞，
  // 不走「渲染 → JS 拒绝 → 回退」那一跳。非价格档没有协议位数锚点，不设限。
  const maxLength = kind === "price" ? priceInputMaxLength(value, market) : undefined;

  // 失焦把价对齐 HL tick；守卫与回填口径归 `priceTickQuantizer` 单点，别在这里再写一份。
  const onBlur = () => {
    if (kind === "price") {
      const snapped = quantizePriceOnBlur(value, market, side);
      if (snapped !== undefined) onChange(snapped);
    }
    onBlurProp?.();
  };

  return (
    <>
      <Field
        size="ticket"
        // 报红边挂外框：原语只管度量与槽位，校验态是订单专属的，不下沉进原语。
        className={`border ${invalid ? "border-short" : "border-transparent"}${className === undefined ? "" : ` ${className}`}`}
        {...(testID === undefined ? {} : { testID })}
        label={label}
        value={value}
        onChangeText={handleChangeText}
        onBlur={onBlur}
        {...(onFocus === undefined ? {} : { onFocus })}
        editable={editable}
        // inputMode 会盖过 keyboardType：signed 档必须不传 inputMode，iOS 才出带 `-` 的键盘。
        {...(signed
          ? { keyboardType: "numbers-and-punctuation" as const }
          : { inputMode: kind === "integer" ? ("numeric" as const) : ("decimal" as const) })}
        {...(maxLength === undefined ? {} : { maxLength })}
        {...(trailing === undefined ? {} : { right: trailing })}
        {...(inputRef === undefined ? {} : { inputRef })}
      />
      {/* 绝对定位零尺寸节点：不进 flex 行、不吃 gap，作兄弟挂着即可，不需要包裹 View。 */}
      <InputRejectionAnnouncer seq={rejectionSeq} />
    </>
  );
}
