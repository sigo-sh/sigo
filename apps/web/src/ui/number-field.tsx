/**
 * `NumberField` —— 数字输入井（label + 井 + 可选前后缀）。
 *
 * 编辑规则在 `lib/number-input.ts`，样式在 `lib/field-shell.ts`；本文件只做渲染与接线。
 */
import { XIcon } from "lucide-react";
import { useId, useRef, useState, type ReactNode, type RefCallback } from "react";

import { Field, FieldError, FieldLabel } from "./field.tsx";
import {
  fieldShellVariants,
  FLOATING_FIELD_INPUT_CLASS,
  FLOATING_FIELD_LABEL_CLASS,
  FLOATING_FIELD_LABEL_UP_CLASS,
  FLOATING_FIELD_SHELL_CLASS,
  type FieldShellVariants,
} from "./lib/field-shell.ts";
import {
  formatForDisplay,
  isEditAcceptable,
  readInsertionHint,
  rejectEdit,
  sanitizeNumberInput,
  type NumberInputParse,
  type NumberInputRejection,
} from "./lib/number-input.ts";
import { cn } from "./lib/utils.ts";

export interface NumberFieldProps extends FieldShellVariants {
  readonly label: string;
  /** label 的释义；Sigo 先用浏览器原生 title 提示，富 tooltip 留给浮层组件票。 */
  readonly labelTooltip?: ReactNode;
  readonly value: string;
  /** 返回 `rejectEdit(...)` 表示否决本次编辑；返回 void 表示接纳。 */
  readonly onChange: (next: string) => void | NumberInputRejection;
  readonly testid?: string;
  readonly inputRef?: RefCallback<HTMLInputElement> | undefined;
  /** 外部校验错误。传入后渲染文案并接通 aria-invalid / aria-describedby。 */
  readonly error?: string | undefined;
  /** 无文案的非法态（仅置 aria-invalid + 红边）。有文案一律用 `error`。 */
  readonly invalid?: boolean;
  readonly placeholder?: string;
  readonly disabled?: boolean;
  readonly layout?: "stacked" | "inline" | "floating";
  readonly emphasis?: "normal" | "strong";
  readonly labelHidden?: boolean;
  readonly clearable?: boolean;
  readonly allowNegative?: boolean;
  readonly parse?: NumberInputParse;
  readonly allowDecimal?: boolean;
  readonly correct?: (v: string) => string;
  readonly display?: (v: string) => string;
  readonly onFocus?: () => void;
  readonly onBlur?: () => void;
  readonly suffix?: ReactNode;
  readonly prefix?: ReactNode;
  /** 根容器样式——仅限布局（宽度 / 外间距）。 */
  readonly className?: string;
  readonly clearLabel?: string;
  readonly invalidMessage?: string;
}

function LabelText({ label, tooltip }: { readonly label: string; readonly tooltip: ReactNode }) {
  if (tooltip === undefined) return <>{label}</>;
  return (
    <span
      className="cursor-help underline decoration-dashed underline-offset-2"
      title={typeof tooltip === "string" ? tooltip : undefined}
    >
      {label}
    </span>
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
  clearLabel = "Clear",
  invalidMessage = "Invalid value",
}: NumberFieldProps) {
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
  const floated = focused || value !== "";
  const shown = focused || value === "" ? value : formatForDisplay(value, display);
  const activeRejection = rejection?.atValue === value ? rejection : undefined;
  const visibleError = error ?? activeRejection?.message;
  const isInvalid = invalid || visibleError !== undefined;
  const announcement =
    activeRejection && activeRejection.message === undefined
      ? invalidMessage + (activeRejection.seq % 2 === 1 ? "​" : "")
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
          : "h-full w-full min-w-0 flex-1 border-none bg-transparent font-mono text-body outline-none",
        "placeholder:text-fg-muted",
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
        // 失焦精度对齐；纠正函数抛错时保留原值，校验交调用方。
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
          className={cn(labelHidden && "sr-only", size === "lg" && "mb-1 text-label font-semibold")}
        >
          <LabelText label={label} tooltip={labelTooltip} />
        </FieldLabel>
      )}
      {/* 井本体的空白按下一律代理给输入框；子元素各走各的。 */}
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
              "min-w-0 shrink truncate text-label text-fg-muted",
              labelHidden && "sr-only",
            )}
            title={label}
          >
            <LabelText label={label} tooltip={labelTooltip} />
          </FieldLabel>
        )}
        {prefix !== undefined && <span className="shrink-0">{prefix}</span>}
        {floating ? (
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
            aria-label={clearLabel}
            className="shrink-0 text-label text-fg-muted transition-colors hover:text-fg"
            // 抢在 input blur 前触发，避免 blur 的 correct 复活已清空的值。
            onMouseDown={(e) => {
              e.preventDefault();
              setRejection(null);
              onChange("");
            }}
          >
            <XIcon aria-hidden="true" className="size-3.5" />
          </button>
        )}
        {suffix !== undefined && (
          <div className="flex h-full shrink-0 items-center gap-2">{suffix}</div>
        )}
      </div>
      {visibleError && <FieldError id={errorId}>{visibleError}</FieldError>}
      <span role="status" aria-live="polite" className="sr-only">
        {announcement}
      </span>
    </Field>
  );
}

/** 后缀分隔竖线。 */
export function SuffixDivider() {
  return <span className="h-4 w-px bg-line-input" />;
}
