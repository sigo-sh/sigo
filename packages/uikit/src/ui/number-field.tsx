/**
 * `NumberField` —— 数字输入井（label + 井 + 可选前后缀）。
 *
 * - 编辑规则（清洗 / 前导零 / 多字符插入整块闸）全在 `lib/number-input.ts`，本文件只做渲染与接线。
 * - 样式吃 `lib/field-shell.ts` 的单一真相源；调用方**不能**覆盖井的颜色 / 边框 / 高度，
 *   需要不同形态就加 variant，别递 className —— 样式契约归组件，这是它能被统一优化的前提。
 * - 非聚焦时按 `display` 投影（仍是裸数字，不加千分位——ADR-0132 Amendment）；聚焦时显示原始可编辑值；失焦经 `correct` 对齐精度。
 * - 三种 `layout`：`stacked` label 在井上（描边凹井）、`inline` label 住井内左侧（描边凹井）、
 *   `floating` 浮动标签填充井（稿 PCField：空且未聚焦时 label 居中，聚焦 / 有值时缩小上浮，值贴井底）。
 */
import { useId, useRef, useState, type JSX, type ReactNode, type RefCallback } from "react";

import {
  fieldShellVariants,
  FLOATING_FIELD_INPUT_CLASS,
  FLOATING_FIELD_LABEL_CLASS,
  FLOATING_FIELD_LABEL_UP_CLASS,
  FLOATING_FIELD_SHELL_CLASS,
  type FieldShellVariants,
} from "@sigla/uikit/lib/field-shell";
import {
  formatForDisplay,
  isEditAcceptable,
  readInsertionHint,
  rejectEdit,
  sanitizeNumberInput,
  type NumberInputParse,
  type NumberInputRejection,
} from "@sigla/uikit/lib/number-input";
import { cn } from "@sigla/uikit/lib/utils";
import { Field, FieldError, FieldLabel } from "@sigla/uikit/ui/field";
import { useLocaleConfig } from "@sigla/uikit/ui/locale-provider";
import { Tooltip } from "@sigla/uikit/ui/tooltip";

export interface NumberFieldProps extends FieldShellVariants {
  readonly label: string;
  /** label 的释义 Tooltip；传入后 label 文字带虚线下划线 + hover 触发。 */
  readonly labelTooltip?: ReactNode;
  readonly value: string;
  /** 返回 `rejectEdit(...)` 表示否决本次编辑；返回 void 表示接纳。 */
  readonly onChange: (next: string) => void | NumberInputRejection;
  readonly testid?: string;
  /** 让宿主能程序化聚焦这格（如下单被拦时聚焦该补的字段）。 */
  readonly inputRef?: RefCallback<HTMLInputElement> | undefined;
  /** 外部校验错误。传入后渲染文案并接通 aria-invalid / aria-describedby。 */
  readonly error?: string | undefined;
  /** 无文案的非法态（仅置 aria-invalid + 红边）。有文案一律用 `error`。 */
  readonly invalid?: boolean;
  readonly placeholder?: string;
  readonly disabled?: boolean;
  /**
   * `inline` 把 label 移进井内左侧、值右对齐（两列紧凑格用）；
   * `floating` 浮动标签填充井（无描边、48 高，`size` / `density` 不生效）。
   */
  readonly layout?: "stacked" | "inline" | "floating";
  /** 值的字重档；`strong` 用于弹窗内的主字段。 */
  readonly emphasis?: "normal" | "strong";
  /** 视觉隐藏 label（仍留给读屏）。 */
  readonly labelHidden?: boolean;
  /** 是否显示清除（×）按钮（默认 true）。 */
  readonly clearable?: boolean;
  /** 保留前导负号，供需展示负值校验反馈的字段使用。 */
  readonly allowNegative?: boolean;
  /** 清洗策略，默认 `permissive`。 */
  readonly parse?: NumberInputParse;
  /** `false` 仅收整数（TWAP 时长等），连小数点都整块拒收。默认 `true`。 */
  readonly allowDecimal?: boolean;
  /**
   * 失焦纠正 / 对齐精度（价格字段如 `(v) => market.roundToValidTick(v, side)`）。
   * 回填值会被原样提交，故必须复用写路径那一个门——不能是「与它同向的另一个门」（ADR-0134 决策 1）。
   */
  readonly correct?: (v: string) => string;
  /** 非聚焦展示投影（价格字段如 `(v) => market.roundToValidTick(v, side)`）；输入框恒为裸串，禁加千分位（ADR-0132 Amendment）。 */
  readonly display?: (v: string) => string;
  readonly onFocus?: () => void;
  readonly onBlur?: () => void;
  /** 右侧后缀（币种 / 单位选择器）。 */
  readonly suffix?: ReactNode;
  /** 输入值左前缀（如止损金额前的负号）。 */
  readonly prefix?: ReactNode;
  /** 根容器样式——**仅限布局**（宽度 / 外间距）。颜色边框高度走 variant。 */
  readonly className?: string;
  /** 清除按钮无障碍名；缺省走 `LocaleProvider` 注入，再缺省走英文内置值。 */
  readonly clearLabel?: string;
  /** 否决兜底文案；优先级同上。 */
  readonly invalidMessage?: string;
}

/** label 文字：无 tooltip 时原样印；有 tooltip 时套虚线下划线的 hover 触发器。 */
function LabelText({
  label,
  tooltip,
}: {
  readonly label: string;
  readonly tooltip: ReactNode;
}): JSX.Element {
  if (tooltip === undefined) return <>{label}</>;
  return (
    <Tooltip content={tooltip} delayDuration={0}>
      {/* 住在 <label> 内，故用 span + role 而非真 button（label 不许嵌可标注控件）。 */}
      <span
        role="button"
        tabIndex={0}
        className="cursor-help underline decoration-dashed underline-offset-2 outline-none"
      >
        {label}
      </span>
    </Tooltip>
  );
}

export function NumberField({
  label,
  labelTooltip,
  value,
  onChange,
  testid,
  inputRef: externalInputRef,
  error,
  invalid = false,
  placeholder,
  disabled = false,
  size,
  density,
  layout = "stacked",
  emphasis = "normal",
  labelHidden = false,
  clearable = true,
  allowNegative = false,
  parse = "permissive",
  allowDecimal = true,
  correct,
  display,
  onFocus,
  onBlur,
  suffix,
  prefix,
  className,
  clearLabel,
  invalidMessage,
}: NumberFieldProps): JSX.Element {
  // 文案优先级：组件 props > LocaleProvider 注入 > 内置英文默认（ADR-0020 决策6）。
  const localeConfig = useLocaleConfig();
  const resolvedClearLabel = clearLabel ?? localeConfig?.numberField?.clearLabel ?? "Clear";
  const resolvedInvalidMessage =
    invalidMessage ?? localeConfig?.numberField?.invalidMessage ?? "Invalid value";
  const generatedId = useId();
  const inputId = `${generatedId}-input`;
  const errorId = `${generatedId}-error`;
  const inputRef = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  // 记录「在哪个受控值上被否决」，值一变否决即失效。带 seq 供无文案变化的连续否决也能重新播报。
  const [rejection, setRejection] = useState<{
    atValue: string;
    message?: string | undefined;
    seq: number;
  } | null>(null);

  const inline = layout === "inline";
  const floating = layout === "floating";
  // 浮动标签的「上浮」态：聚焦或已有值。
  const floated = focused || value !== "";
  const shown = focused || value === "" ? value : formatForDisplay(value, display);
  const activeRejection = rejection?.atValue === value ? rejection : undefined;
  // 有文案 = 范围轴，走可见错误（ADR-0140 决策 2/4）；无文案 = 精度轴，只进 sr-only 播报（决策 3）。
  const visibleError = error ?? activeRejection?.message;
  const isInvalid = invalid || visibleError !== undefined;
  // 连续拒绝文案不变时 aria-live 不会重播；用零宽空格随 seq 奇偶切换制造文本差异，逼读屏重新播报。
  const announcement =
    activeRejection && activeRejection.message === undefined
      ? resolvedInvalidMessage + (activeRejection.seq % 2 === 1 ? "​" : "")
      : "";

  const inputEl = (
    <input
      ref={(node) => {
        inputRef.current = node;
        return externalInputRef?.(node);
      }}
      id={inputId}
      type="text"
      inputMode="decimal"
      aria-invalid={isInvalid || undefined}
      aria-describedby={visibleError ? errorId : undefined}
      data-testid={testid}
      placeholder={placeholder}
      disabled={disabled}
      value={shown}
      className={cn(
        floating
          ? FLOATING_FIELD_INPUT_CLASS
          : "text-body h-full w-full min-w-0 flex-1 border-none bg-transparent font-mono outline-none",
        "placeholder:text-muted-foreground",
        // 浮动井 label 居中时值行在它下方，占位符要藏起来，等 label 上浮再露出
        floating && !floated && "placeholder:text-transparent",
        inline && "text-right",
        !floating && size === "sm" && "text-label",
        emphasis === "strong" && "font-bold",
      )}
      onFocus={() => {
        setFocused(true);
        onFocus?.();
      }}
      onBlur={() => {
        setFocused(false);
        // 失焦精度对齐；formatSize 对 0 等会抛，吞掉保留原值（校验交 PreSubmitValidator）。
        if (correct && value !== "") {
          try {
            onChange(correct(value));
          } catch {
            /* 保留原值 */
          }
        }
        onBlur?.();
      }}
      onChange={(e) => {
        // 多字符插入整块闸挂在受控值的唯一入口上：粘贴 / 拖放 / 听写 / 自动填充都只经过这里（SIGLA-1096）。
        const acceptable = isEditAcceptable(
          shown,
          e.target.value,
          { allowNegative, allowDecimal },
          readInsertionHint(e.nativeEvent),
        );
        const result = acceptable
          ? onChange(sanitizeNumberInput(e.target.value, { allowNegative, parse, allowDecimal }))
          : rejectEdit();
        if (result?.rejected) {
          setRejection((prev) => ({
            atValue: value,
            message: result.message,
            seq: (prev?.seq ?? 0) + 1,
          }));
          return;
        }
        setRejection(null);
      }}
    />
  );

  return (
    <Field
      data-invalid={isInvalid}
      data-disabled={disabled}
      className={cn("flex w-full min-w-0 flex-col gap-1", className)}
    >
      {!inline && !floating && (
        <FieldLabel
          htmlFor={inputId}
          className={cn(labelHidden && "sr-only", size === "lg" && "text-label mb-1 font-semibold")}
        >
          <LabelText label={label} tooltip={labelTooltip} />
        </FieldLabel>
      )}
      {/* 井的内边距 / 子项间隙不属于任何子元素，点上去原本什么都不发生（实测 48 高的井只有
          label 区能聚焦）。落在井本体上的按下一律代理给输入框；子元素（label / 清除 / 后缀）各走各的。
          用 mousedown + preventDefault 而非 click：避免先把焦点丢给 body 再抢回来，触发一次多余的 blur 纠正。 */}
      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- 仅鼠标点击代理聚焦（纯命中区扩展），键盘用户直接 Tab 到 input，无交互语义 */}
      <div
        data-invalid={isInvalid || undefined}
        data-disabled={disabled || undefined}
        className={floating ? FLOATING_FIELD_SHELL_CLASS : fieldShellVariants({ size, density })}
        onMouseDown={(event) => {
          if (event.target !== event.currentTarget || disabled) return;
          event.preventDefault();
          inputRef.current?.focus();
        }}
      >
        {inline && (
          <FieldLabel
            htmlFor={inputId}
            className={cn(
              "text-muted-foreground text-label min-w-0 shrink truncate",
              // inline 档的 label 住在井内；隐藏时只留给读屏（如 % 小框，视觉上靠后缀 "%" 表意）。
              labelHidden && "sr-only",
            )}
            title={label}
          >
            <LabelText label={label} tooltip={labelTooltip} />
          </FieldLabel>
        )}
        {prefix !== undefined && <span className="shrink-0">{prefix}</span>}
        {floating ? (
          // 整块是 label：值行只占井底 16px，点到标题 / 空白也原生聚焦到输入框；井内按钮（清除 / 后缀）不受影响。
          <label htmlFor={inputId} className="relative h-full min-w-0 flex-1 cursor-text">
            <span
              className={cn(
                FLOATING_FIELD_LABEL_CLASS,
                floated && FLOATING_FIELD_LABEL_UP_CLASS,
                labelHidden && "sr-only",
              )}
              title={label}
            >
              <LabelText label={label} tooltip={labelTooltip} />
            </span>
            {inputEl}
          </label>
        ) : (
          inputEl
        )}
        {clearable && value !== "" && (
          <button
            type="button"
            data-testid={testid ? `${testid}-clear` : undefined}
            aria-label={resolvedClearLabel}
            className="text-muted-foreground hover:text-foreground text-label shrink-0 transition-colors"
            // onMouseDown 抢在 input blur 前触发，避免 blur 的 correct 复活已清空的值。
            onMouseDown={(e) => {
              e.preventDefault();
              setRejection(null);
              onChange("");
            }}
          >
            {"✕"}
          </button>
        )}
        {/* h-full：让后缀触发器（单位下拉等）能 `h-full` 撑满井高，命中区不再只有一行字那么高。 */}
        {suffix !== undefined && (
          <div className="flex h-full shrink-0 items-center gap-2">{suffix}</div>
        )}
      </div>
      {visibleError && <FieldError id={errorId}>{visibleError}</FieldError>}
      {/* 精度轴静默拒绝的唯一反馈通道（ADR-0140 决策 3）：零布局高度，仅读屏可感知。 */}
      <span role="status" aria-live="polite" className="sr-only">
        {announcement}
      </span>
    </Field>
  );
}

/** 后缀分隔竖线。 */
export function SuffixDivider(): JSX.Element {
  return <span className="bg-input h-4 w-px" />;
}
