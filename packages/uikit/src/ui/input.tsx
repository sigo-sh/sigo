import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@sigla/uikit/lib/utils";

// 输入框容器样式
// 井（底 + 边 + 聚焦边）走 --input-well* 三槽，与 lib/field-shell.ts 同一契约：稿的输入井是
// 描边凹井，聚焦只提亮边色、不画彩色 ring（SIGLA-709，承 b22c0065b 的 NumberField 先例）。
const inputVariants = cva(
  [
    "flex w-full items-center gap-4 rounded-control overflow-clip transition-colors outline-none",
    "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-5",
  ],
  {
    variants: {
      variant: {
        default: "bg-fill-2 border border-input-well-edge",
        inside: "bg-fill-2 border border-input-well-edge",
        order: "bg-fill-2 border border-input-well-edge",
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
        // 聚焦仅边变色，无 ring；错误态显式压过聚焦（同特异性下由产物顺序定胜负，不能靠默认）
        true: "border-destructive focus-within:border-destructive",
        false: "focus-within:border-input-well-edge-focus",
      },
    },
    compoundVariants: [
      // inside + destructive：井底跟着染红一层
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
    // error 存在时自动启用 destructive
    const destructive = !!error || destructiveProp;
    const hasWrapper = !!label || !!hint || !!error;
    const message = error || hint;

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
        {leftIcon && <div className="text-muted-foreground shrink-0">{leftIcon}</div>}
        <input
          ref={ref}
          id={id}
          disabled={disabled}
          data-slot="input-control"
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
            htmlFor={id}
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
