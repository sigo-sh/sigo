// 「盒式输入框」的唯一实现（SIGLA-639；sheet 内外合一为一件，宿主差异收在输入本体 `Input` 内部，ADR-0176）。
//
// 形态是**浮动 label**（ADR-0136 决策 1，换代自 placeholder 形态）：空且未聚焦时 label 居中充当占位，
// 聚焦或有值时缩放上移到框的左上角常驻——用户敲完第一个字仍看得见这格要填什么。
// `placeholder` 槽随之废除；连带认下「"0.00" 这类精度暗示消失」，要补也补在框下 hint 行，不把 placeholder 加回来。
//
// 四档度量枚举照稿钦定，**不开放 height / pad / radius / fontSize 数值 props**（开了就是把本件打回
// 手搓外框时代，曾出现 52/46/py-1 三套高度）。圆角归 fixed 类（ADR-0203 决策 5：iOS 文本框不是胶囊），
// 每档钉一个 `RAD` 具名档，值冻结为迁移前的派生结果（括号里）：
//   md（默认）= sheet 主档：52(r14) / pad 14 / 值 16 / rest 14 / label 11（CloseSheet · Margin · TP/SL Fixed Size）
//   sm         = TP/SL 腿双列紧凑框：46(r12) / pad 13 / 值 14 / rest 14（触发价 / 金额 / 限价）
//   ticket     = 下单票据框：48(r12) / 值 16 / rest 14（稿 `FloatField` 缺省档，`screen-trade.jsx` 票据各框）
//   auth       = 登录 / onboarding 大框：56(r14) / pad 18 / 值 16 / rest 16 / 上浮 label caption 11
//                （`MobileField` auth 档；静息与值同字号，上浮收到 caption）
//
// 值默认走等宽数字体（本件主要服务数值输入）；`mono={false}` 换普通字体，罩的是邮箱这类非数值内容
// （照稿 `screen-onboarding.jsx:481` 的 `mono={false}`）。
//
// 动画走 Reanimated 4 的 **CSS transitions**（ADR-0122 决策 3 对「state A→B 过渡」的范式裁定）：
// 🔴 不得为此新开 shared value。动的是 `transform`（scale + translateY），**不动 `fontSize`**——
// 改字号触发文本重排，安卓会抖。时长与缓动一律取 `motionTokens`，不写字面量。
import { useState, type ReactNode, type Ref } from "react";
import { Pressable, Text, View, type TextInputInstance, type TextInputProps } from "react-native";
import Animated from "react-native-reanimated";
import { useLingui } from "@lingui/react/macro";

import { typeRamp } from "../../../platform/theme/typeRamp.generated";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { motionDurations, motionEasings } from "../../foundation/motionTokens";
import { RAD } from "../../foundation/radius";
import { Icon } from "../../primitives/icon/Icon";
import { Input } from "../../primitives/input/Input";
import { useNumericDoneLabel } from "../../primitives/input/numericKeyboardAccessory";

export type FieldSize = "md" | "sm" | "ticket" | "auth";

/** 一档度量的全部数值，照稿钦定；`gap` 是 label 底与值顶之间的竖直间距。 */
interface FieldMetrics {
  readonly height: number;
  readonly radius: number;
  readonly pad: number;
  readonly fontSize: number;
  /** label 未上浮时的字号（充当占位）。 */
  readonly restSize: number;
  /** label 上浮后的字号——只用来算缩放比，不真的改 fontSize。 */
  readonly labelSize: number;
  readonly gap: number;
}

// 三个字号读 mobile 字号阶梯（ADR-0186，源 = design-tokens 的 MOBILE_TYPE_RAMP），不写数字：
// 旧值按 ADR 映射落档——md 值 15 → title 16、rest 13 → body 14、label 10.5 → caption 11。
const FIELD_METRICS: Record<FieldSize, FieldMetrics> = {
  md: {
    height: 52,
    radius: RAD.card,
    pad: 14,
    fontSize: typeRamp.title.size,
    restSize: typeRamp.body.size,
    labelSize: typeRamp.caption.size,
    gap: 5,
  },
  sm: {
    height: 46,
    radius: RAD.xl,
    pad: 13,
    fontSize: typeRamp.body.size,
    restSize: typeRamp.body.size,
    labelSize: typeRamp.caption.size,
    gap: 5,
  },
  ticket: {
    height: 48,
    radius: RAD.xl,
    pad: 12,
    fontSize: typeRamp.title.size,
    restSize: typeRamp.body.size,
    labelSize: typeRamp.caption.size,
    gap: 5,
  },
  auth: {
    height: 56,
    radius: RAD.card,
    pad: 18,
    fontSize: typeRamp.title.size,
    restSize: typeRamp.title.size,
    labelSize: typeRamp.caption.size,
    gap: 5,
  },
};

/** 值行与 label 行的竖直摆位（照稿 `ui.jsx` FloatField 的同名算式）。 */
function layoutOf(m: FieldMetrics) {
  const valueHeight = m.fontSize * 1.1;
  const bottom = Math.max(3, Math.round((m.height - valueHeight - m.labelSize - m.gap) / 2));
  return {
    valueHeight,
    /** 值行距框底的内距。 */
    bottom,
    /** label 上浮位移（框中线 → 值行上方那条 label 线）。 */
    lift: bottom + valueHeight + m.gap + m.labelSize / 2 - m.height / 2,
    /** 上浮后的缩放比——用 transform 表达字号变化，避开文本重排。 */
    scale: m.labelSize / m.restSize,
  };
}

/**
 * 「怎么打字」这一轴——键盘类型 / 自动填充 / 提交键，原样透传给输入本体。
 *
 * 🔒 白名单 `Pick`，不是整个 `TextInputProps`：外框度量与配色仍归原语独占（`style` / `className` /
 * `placeholderTextColor` 一概不开放），开了就回到决策 3 否掉的「数值 props」形态。
 */
type FieldInputBehavior = Pick<
  TextInputProps,
  | "autoCapitalize"
  | "autoComplete"
  | "autoCorrect"
  | "autoFocus"
  | "keyboardType"
  // native 同步档的键入期闸：超长按键在 native 层就被吞，不走「渲染 → JS 拒绝 → 回退」那一跳
  // （`TextInput.js` 的 `lastNativeText !== props.value`，设备实测该跳可见 ~167ms）。
  // 算长度是调用点的业务事（HL tick 规则归 `priceTickQuantizer`），原语只负责透传。
  | "maxLength"
  | "returnKeyType"
  | "textContentType"
  | "onSubmitEditing"
  | "selectTextOnFocus"
  // 密文框（API key 等凭证粘贴，SIGLA-1655）：遮显、关自动纠错与输入法学习。
  | "secureTextEntry"
>;

export interface FieldProps extends FieldInputBehavior {
  value: string;
  onChangeText: (text: string) => void;
  /**
   * 可见 label（浮动）。收 `string` 不收 `<Trans>`：调用方用 t`` 即可，且它默认充当读屏可访问名。
   */
  label: string;
  editable?: boolean;
  inputMode?: "decimal" | "numeric" | "email";
  /** 尺寸档（默认 md）。见文件头四档说明。 */
  size?: FieldSize;
  /** 值是否走等宽数字体（默认 true）；邮箱这类非数值内容传 false 换普通字体。 */
  mono?: boolean;
  /** 传入则在有值时显示清除 ×。 */
  onClear?: () => void;
  /** 清除键的 testID（UI flow 定位用）。 */
  clearTestID?: string;
  /**
   * 密文框：自己管遮显和右侧眼睛（Show / Hide）。不要再同时传 `secureTextEntry`——
   * 那个只是裸透传，不带眼睛。
   */
  secure?: boolean;
  /** 右侧纯文本单位（币种 / USDC），照稿 13/700 前景色、无填充 chip。 */
  unit?: string;
  /** 左附件（TP/SL 止损腿的 − 号）。 */
  left?: ReactNode;
  /** 自定义右附件（覆盖 unit）——单位下拉、框内 `Best` 键等。 */
  right?: ReactNode;
  /** 容器透传（flex 分配 / 外边距）。 */
  className?: string;
  /** 仅在读屏可读名 ≠ 可见 label 时传；默认取 `label`。 */
  accessibilityLabel?: string;
  /** 输入本体的 testID（UI flow 定位用）。 */
  testID?: string;
  /** 接到原生 TextInput，供表单程序化 focus。 */
  inputRef?: Ref<TextInputInstance>;
  onFocus?: () => void;
  onBlur?: () => void;
}

export function Field({
  value,
  onChangeText,
  label,
  editable,
  inputMode,
  size = "md",
  mono = true,
  onClear,
  clearTestID,
  unit,
  left,
  right,
  className,
  accessibilityLabel,
  testID,
  inputRef,
  onFocus,
  onBlur,
  autoCapitalize,
  autoComplete,
  autoCorrect,
  autoFocus,
  keyboardType,
  maxLength,
  returnKeyType,
  textContentType,
  onSubmitEditing,
  selectTextOnFocus,
  secureTextEntry,
  secure = false,
}: FieldProps) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const [focused, setFocused] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const masked = secure && !revealed;
  const doneLabel = useNumericDoneLabel(inputMode, keyboardType);
  const metrics = FIELD_METRICS[size];
  const { valueHeight, bottom, lift, scale } = layoutOf(metrics);
  // 「上浮态」= 聚焦 或 有值。有值时不回落，否则一失焦就又盖住已填内容。
  const up = focused || value.length > 0;

  const rightNode = right ?? unit;
  const hasRight = rightNode !== undefined || (onClear != null && value.length > 0) || secure;
  // gap 恒在：清除键出现只该收窄输入宽度，不该让左附件与文字横向跳一下。
  const box = [
    "flex-row items-center bg-fill-2",
    hasRight || left != null ? (size === "md" ? "gap-2" : "gap-1") : undefined,
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <View
      className={box}
      style={{
        height: metrics.height,
        borderRadius: metrics.radius,
        paddingHorizontal: metrics.pad,
      }}
    >
      {left}
      <View className="h-full min-w-0 flex-1">
        {/* label 层：绝对铺满、竖直居中，缩放锚点钉在左侧中线，故上浮时左边缘不动。 */}
        <View className="absolute inset-0 items-start justify-center" pointerEvents="none">
          <Animated.Text
            numberOfLines={1}
            className="font-medium text-text-3"
            style={{
              fontSize: metrics.restSize,
              transformOrigin: "left center",
              transform: [{ translateY: up ? -lift : 0 }, { scale: up ? scale : 1 }],
              transitionProperty: "transform",
              transitionDuration: motionDurations.fieldLabel,
              transitionTimingFunction: motionEasings.fieldLabel,
            }}
          >
            {label}
          </Animated.Text>
        </View>
        {/* 输入行为档逐个条件透传（`exactOptionalPropertyTypes` 下不能显式传 undefined）：
            🔴 别「顺手收成一个 rest 对象再 spread」——那是每帧新对象，React Compiler 的 memo 依赖
            当场失效，输入本体会跟着宿主每帧重渲（`SpotOrderInputs.integration.test.tsx` 会红）。 */}
        <Input
          {...(autoCapitalize === undefined ? {} : { autoCapitalize })}
          {...(autoComplete === undefined ? {} : { autoComplete })}
          {...(autoCorrect === undefined ? {} : { autoCorrect })}
          {...(autoFocus === undefined ? {} : { autoFocus })}
          {...(keyboardType === undefined ? {} : { keyboardType })}
          {...(maxLength === undefined ? {} : { maxLength })}
          {...(returnKeyType === undefined ? {} : { returnKeyType })}
          {...(textContentType === undefined ? {} : { textContentType })}
          {...(onSubmitEditing === undefined ? {} : { onSubmitEditing })}
          {...(selectTextOnFocus === undefined ? {} : { selectTextOnFocus })}
          {...(secure
            ? { secureTextEntry: masked }
            : secureTextEntry === undefined
              ? {}
              : { secureTextEntry })}
          {...(doneLabel === undefined ? {} : { inputAccessoryViewButtonLabel: doneLabel })}
          {...(testID === undefined ? {} : { testID })}
          {...(inputRef === undefined ? {} : { inputRef })}
          accessibilityLabel={accessibilityLabel ?? label}
          value={value}
          onChangeText={onChangeText}
          {...(editable === undefined ? {} : { editable })}
          {...(inputMode === undefined ? {} : { inputMode })}
          onFocus={() => {
            setFocused(true);
            onFocus?.();
          }}
          onBlur={() => {
            setFocused(false);
            onBlur?.();
          }}
          // 绝对铺满而不是只占值行：整个框高都可点，点上半区也进得了输入；
          // 文字靠上下内距压到值行上（单行输入在内容盒里竖直居中）。
          className={mono ? "font-mono-bold text-foreground" : "font-semibold text-foreground"}
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            paddingTop: metrics.height - bottom - valueHeight,
            paddingBottom: bottom,
            paddingHorizontal: 0,
            fontSize: metrics.fontSize,
          }}
        />
      </View>
      {onClear != null && value.length > 0 && (
        <Pressable
          {...(clearTestID === undefined ? {} : { testID: clearTestID })}
          hitSlop={8}
          onPress={onClear}
        >
          <Icon name="close" size={15} color={colors.text3} />
        </Pressable>
      )}
      {typeof rightNode === "string" ? (
        // 单位文本自带左内距（照稿 coin div pl-4）；右侧由外框的等距 padding 收边
        <Text className="pl-1 text-body font-bold text-foreground">{rightNode}</Text>
      ) : (
        rightNode
      )}
      {secure && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={revealed ? t`Hide` : t`Show`}
          hitSlop={8}
          onPress={() => setRevealed((current) => !current)}
          className="-mr-[4px] p-[4px]"
        >
          <Icon
            name={revealed ? "eye-off-outline" : "eye-outline"}
            size={18}
            color={colors.mutedForeground}
          />
        </Pressable>
      )}
    </View>
  );
}
