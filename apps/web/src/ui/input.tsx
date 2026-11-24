import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";

import { cn } from "./lib/utils.ts";

// 输入井（底 + 边 + 聚焦边）：描边凹井，聚焦只提亮边色、不画彩色 ring。
const inputVariants = cva(
  [
    "flex w-full items-center gap-4 overflow-clip rounded-control transition-colors outline-none",
    "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-5",
  ],
  {
    variants: {
      variant: {
        default: "border border-input-well-edge bg-fill-2",
        inside: "border border-input-well-edge bg-fill-2",
        order: "border border-input-well-edge bg-fill-2",
        bare: "rounded-none border border-transparent",
      },
      size: {
        xs: "h-4 px-0 py-0 text-label leading-[18px]",
        sm: "h-[26px] px-1.5 py-1 text-label leading-[18px]",
        md: "h-10 px-3 text-body leading-[22px]",
        lg: "h-11 px-4 text-title leading-6",
      },
      align: {
        left: "text-left",
        center: "text-center",
      },
      destructive: {
        true: "border-destructive focus-within:border-destructive",
        false: "focus-within:border-input-well-edge-focus",
      },
    },
    compoundVariants: [
      {
        variant: "inside",
        destructive: true,
        className: "bg-destructive/10",
      },
    ],
    defaultVariants: {
      variant: "default",
      size: "md",
      align: "left",
      destructive: false,
    },
  },
);

type InputProps = Omit<React.ComponentPropsWithoutRef<"input">, "size"> &
  VariantProps<typeof inputVariants> & {
    /** 左侧图标 */
    leftIcon?: React.ReactNode;
    /** 右侧附加内容（如下拉选项） */
    suffix?: React.ReactNode;
    /** 标签文本 */
    label?: React.ReactNode;
    /** 提示文本（正常状态显示） */
    hint?: React.ReactNode;
    /** 错误文本（优先级高于 hint，显示时自动启用 destructive 样式） */
    error?: React.ReactNode;
  };

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  (
    {
      className,
      variant = "default",
      size = "md",
      align = "left",
      destructive: destructiveProp = false,
      leftIcon,
      suffix,
      label,
      hint,
      error,
      disabled,
      id,
      style,
      ...props
    },
    ref,
  ) => {
    const generatedId = React.useId();
    const inputId = id ?? `${generatedId}-input`;
    const destructive = !!error || destructiveProp;
    const hasWrapper = !!label || !!hint || !!error;
    const message = error || hint;
    const messageId = `${inputId}-message`;

    const inputBox = (
      <div
        data-slot="input"
        data-disabled={disabled || undefined}
        className={cn(
          inputVariants({ variant, size, align, destructive }),
          disabled && "pointer-events-none opacity-50",
          !hasWrapper && className,
        )}
      >
        {leftIcon && <div className="shrink-0 text-muted-foreground">{leftIcon}</div>}
        <input
          ref={ref}
          id={inputId}
          disabled={disabled}
          data-slot="input-control"
          aria-invalid={error ? true : undefined}
          aria-describedby={message ? messageId : undefined}
          style={
            {
              "--input-autofill-bg": variant === "bare" ? "transparent" : "var(--color-fill-2)",
              ...style,
            } as React.CSSProperties
          }
          className={cn(
            "min-w-0 flex-1 bg-transparent outline-none",
            "text-foreground placeholder:text-muted-foreground",
            align === "center" && "text-center",
          )}
          {...props}
        />
        {suffix && <div className={cn("shrink-0", disabled && "opacity-20")}>{suffix}</div>}
      </div>
    );

    if (!hasWrapper) return inputBox;

    return (
      <div className={cn("flex w-full flex-col items-start gap-1", className)}>
        {label && (
          <label
            htmlFor={inputId}
            className={cn(
              "text-muted-foreground",
              size === "lg" ? "text-body leading-[22px]" : "text-label leading-[18px]",
            )}
          >
            {label}
          </label>
        )}
        {inputBox}
        {message && (
          <p
            id={messageId}
            role={error ? "alert" : undefined}
            className={cn(
              "text-label leading-[18px]",
              error ? "text-destructive" : "text-muted-foreground",
            )}
          >
            {message}
          </p>
        )}
      </div>
    );
  },
);
Input.displayName = "Input";

export { Input, inputVariants };
export type { InputProps };
