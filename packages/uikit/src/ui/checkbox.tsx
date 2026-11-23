"use client";

import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { CheckIcon, MinusIcon } from "lucide-react";
import { Checkbox as CheckboxPrimitive } from "radix-ui";

import { cn } from "@sigla/uikit/lib/utils";

// 未选态 = 透明底 + --control-edge 描边（稿 `checkBorder`，SIGLA-709）；选中态 = --primary 实底，勾用 --primary-foreground。
// focus-visible ring 仍走 --ring（info）：稿只画了鼠标态，键盘可达性不因跟稿而退。
const checkboxVariants = cva(
  "peer shrink-0 cursor-pointer rounded-control border border-control-edge bg-transparent transition-colors outline-none data-[state=checked]:bg-primary data-[state=checked]:border-primary data-[state=checked]:text-primary-foreground data-[state=indeterminate]:bg-primary data-[state=indeterminate]:border-primary data-[state=indeterminate]:text-primary-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50",
  {
    variants: {
      size: {
        sm: "size-3.5",
        md: "size-4",
      },
    },
    defaultVariants: { size: "sm" },
  },
);

const iconSizeMap = { sm: "size-2.5", md: "size-3" } as const;

function Checkbox({
  ref,
  className,
  checked,
  size = "sm",
  ...props
}: React.ComponentProps<typeof CheckboxPrimitive.Root> & VariantProps<typeof checkboxVariants>) {
  return (
    <CheckboxPrimitive.Root
      ref={ref}
      data-slot="checkbox"
      data-size={size}
      className={cn(checkboxVariants({ size }), className)}
      {...(checked !== undefined && { checked })}
      {...props}
    >
      <CheckboxPrimitive.Indicator
        data-slot="checkbox-indicator"
        className="flex items-center justify-center text-current"
      >
        {checked === "indeterminate" ? (
          <MinusIcon className={`${iconSizeMap[size ?? "sm"]} text-current`} />
        ) : (
          <CheckIcon className={`${iconSizeMap[size ?? "sm"]} text-current`} />
        )}
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

export { Checkbox, checkboxVariants };
