import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "./lib/utils.js";

// 输入井（底 + 边 + 聚焦边）：描边凹井，聚焦只提亮边色、不画彩色 ring。
// label / hint / error 等字段包装在 HERD-16 作为 Field 组合件迁入。
const inputVariants = cva(
  [
    "flex w-full items-center gap-4 rounded-control overflow-clip transition-colors outline-none",
    "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-5",
  ],
  {
    variants: {
      variant: {
        default: "bg-fill-2 border border-input-well-edge",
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
    defaultVariants: {
      variant: "default",
      size: "md",
      align: "left",
      destructive: false,
    },
  },
);

type InputProps = Omit<React.ComponentPropsWithoutRef<"input">, "size"> &
  VariantProps<typeof inputVariants>;

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, variant = "default", size = "md", align = "left", destructive = false, ...props }, ref) => {
    return (
      <div
        data-slot="input"
        className={cn(inputVariants({ variant, size, align, destructive }), className)}
      >
        <input
          ref={ref}
          data-slot="input-control"
          style={
            {
              "--input-autofill-bg": variant === "bare" ? "transparent" : "var(--color-fill-2)",
            } as React.CSSProperties
          }
          className={cn(
            "min-w-0 flex-1 bg-transparent outline-none",
            "text-foreground placeholder:text-muted-foreground",
            align === "center" && "text-center",
          )}
          {...props}
        />
      </div>
    );
  },
);
Input.displayName = "Input";

export { Input, inputVariants };
export type { InputProps };
