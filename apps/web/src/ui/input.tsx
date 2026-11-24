import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "./lib/utils.js";

// 输入井（底 + 边 + 聚焦边）与 lib/field-shell 同一契约：描边凹井，
// 聚焦只提亮边色、不画彩色 ring。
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
        bare: "rounded-none border border-transparent",
      },
      size: {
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
    leftIcon?: React.ReactNode;
    suffix?: React.ReactNode;
    label?: React.ReactNode;
    hint?: React.ReactNode;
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
