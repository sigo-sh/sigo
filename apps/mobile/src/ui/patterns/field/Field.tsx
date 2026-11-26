// 「盒式输入框」的唯一实现 —— 浮动 label 形态（换代自 placeholder 形态）：
// 空且未聚焦时 label 居中充当占位，聚焦或有值时缩放上移到框的左上角常驻。
//
// 四档度量枚举照稿钦定，不开放 height / pad / radius / fontSize 数值 props：
//   md（默认）= 主档：52(r14) / pad 14 / 值 16 / rest 14 / label 11
//   sm         = 双列紧凑框：46(r12) / pad 13 / 值 14 / rest 14
//   ticket     = 票据框：48(r12) / 值 16 / rest 14
//   auth       = 登录 / onboarding 大框：56(r14) / pad 18 / 值 16 / rest 16
//
// 值默认走等宽数字体；`mono={false}` 换普通字体。
// 动画走 Reanimated 4 的 CSS transitions，动 `transform`（scale + translateY），不改 `fontSize`。
import { useState, type ReactNode, type Ref } from "react";
import { Pressable, Text, View, type TextInputInstance, type TextInputProps } from "react-native";
import Animated from "react-native-reanimated";

import { type TypeRamp, useTypeRamp } from "../../../platform/theme/typeRamp.ts";
import { useThemeColors } from "../../../platform/theme/useThemeColors.ts";
import { motionDurations, motionEasings } from "../../foundation/motionTokens.ts";
import { RAD } from "../../foundation/radius.ts";
import { Icon } from "../../primitives/icon/Icon.tsx";
import { Input } from "../../primitives/input/Input.tsx";
import { numericDoneLabel } from "../../primitives/input/numericKeyboardAccessory.ts";

export type FieldSize = "md" | "sm" | "ticket" | "auth";

interface FieldMetrics {
  readonly height: number;
  readonly radius: number;
  readonly pad: number;
  readonly fontSize: number;
  /** label 未上浮时的字号（充当占位）。 */
  readonly restSize: number;
  /** label 上浮后的字号 —— 只用来算缩放比，不真的改 fontSize。 */
  readonly labelSize: number;
  readonly gap: number;
}

/** 字号随平台字号阶梯（useTypeRamp），尺寸档本身两端相同。 */
function fieldMetrics(typeRamp: TypeRamp): Record<FieldSize, FieldMetrics> {
  return {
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
}

/** 值行与 label 行的竖直摆位。 */
function layoutOf(m: FieldMetrics) {
  const valueHeight = m.fontSize * 1.1;
  const bottom = Math.max(3, Math.round((m.height - valueHeight - m.labelSize - m.gap) / 2));
  return {
    valueHeight,
    /** 值行距框底的内距。 */
    bottom,
    /** label 上浮位移（框中线 → 值行上方那条 label 线）。 */
    lift: bottom + valueHeight + m.gap + m.labelSize / 2 - m.height / 2,
    /** 上浮后的缩放比 —— 用 transform 表达字号变化，避开文本重排。 */
    scale: m.labelSize / m.restSize,
  };
}

/**
 * 「怎么打字」这一轴 —— 键盘类型 / 自动填充 / 提交键，原样透传给输入本体。
 * 白名单 `Pick`，不是整个 `TextInputProps`：外框度量与配色仍归原语独占。
 */
type FieldInputBehavior = Pick<
  TextInputProps,
  | "autoCapitalize"
  | "autoComplete"
  | "autoCorrect"
  | "autoFocus"
  | "keyboardType"
  | "maxLength"
  | "returnKeyType"
  | "textContentType"
  | "onSubmitEditing"
  | "selectTextOnFocus"
  | "secureTextEntry"
>;

export interface FieldProps extends FieldInputBehavior {
  value: string;
  onChangeText: (text: string) => void;
  /** 可见 label（浮动），默认充当读屏可访问名。 */
  label: string;
  editable?: boolean;
  inputMode?: "decimal" | "numeric" | "email";
  /** 尺寸档（默认 md）。 */
  size?: FieldSize;
  /** 值是否走等宽数字体（默认 true）；邮箱这类非数值内容传 false。 */
  mono?: boolean;
  /** 传入则在有值时显示清除 ×。 */
  onClear?: () => void;
  /** 清除键的 testID。 */
  clearTestID?: string;
  /**
   * 密文框：自己管遮显和右侧眼睛（显示 / 隐藏）。
   * 不要再同时传 `secureTextEntry` —— 那个只是裸透传，不带眼睛。
   */
  secure?: boolean;
  /** 右侧纯文本单位。 */
  unit?: string;
  /** 左附件。 */
  left?: ReactNode;
  /** 自定义右附件（覆盖 unit）。 */
  right?: ReactNode;
  /** 容器透传（flex 分配 / 外边距）。 */
  className?: string;
  /** 仅在读屏可读名 ≠ 可见 label 时传；默认取 `label`。 */
  accessibilityLabel?: string;
  /** 输入本体的 testID。 */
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
  const colors = useThemeColors();
  const [focused, setFocused] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const masked = secure && !revealed;
  const doneLabel = numericDoneLabel(inputMode, keyboardType);
  const metrics = fieldMetrics(useTypeRamp())[size];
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
        {/* 输入行为档逐个条件透传：别「顺手收成一个 rest 对象再 spread」——那是每帧新对象，
            React Compiler 的 memo 依赖当场失效。 */}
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
          // 文字靠上下内距压到值行上。
          className={mono ? "text-foreground font-mono-bold" : "font-semibold text-foreground"}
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
          accessibilityRole="button"
          accessibilityLabel="清除"
          hitSlop={8}
          onPress={onClear}
        >
          <Icon name="close" size={15} color={colors.text3} />
        </Pressable>
      )}
      {typeof rightNode === "string" ? (
        <Text className="pl-1 text-body font-bold text-foreground">{rightNode}</Text>
      ) : (
        rightNode
      )}
      {secure && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={revealed ? "隐藏" : "显示"}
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
