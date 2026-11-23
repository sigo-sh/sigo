import * as React from "react";
import { Check } from "lucide-react";
import { RadioGroup as RadioGroupPrimitive } from "radix-ui";

import { cn } from "@sigla/uikit/lib/utils";

const RadioGroup = React.forwardRef<
  React.ElementRef<typeof RadioGroupPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof RadioGroupPrimitive.Root>
>(({ className, ...props }, ref) => {
  return (
    <RadioGroupPrimitive.Root
      ref={ref}
      data-slot="radio-group"
      className={cn("grid gap-3", className)}
      {...props}
    />
  );
});
RadioGroup.displayName = "RadioGroup";

const RadioGroupItem = React.forwardRef<
  React.ElementRef<typeof RadioGroupPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof RadioGroupPrimitive.Item>
>(({ className, ...props }, ref) => {
  return (
    <RadioGroupPrimitive.Item
      ref={ref}
      data-slot="radio-group-item"
      className={cn(
        // 稿（trade-config-modals）：透明底，环用 inset 阴影画——未选 1.5px --control-edge，
        // 选中 5px --primary 粗环、中心留空；不再用中心实心点（SIGLA-709）。
        // 键盘聚焦仍走 outline（inset ring 位已被环占用，ring 会盖掉它）。
        "ring-control-edge aspect-square size-4 shrink-0 rounded-full bg-transparent ring-[1.5px] transition-shadow outline-none ring-inset",
        "data-[state=checked]:ring-primary data-[state=checked]:ring-[5px]",
        "focus-visible:outline-ring/50 focus-visible:outline-2 focus-visible:outline-offset-2",
        "aria-invalid:ring-destructive disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    ></RadioGroupPrimitive.Item>
  );
});
RadioGroupItem.displayName = "RadioGroupItem";

/** 整行可选的单选（选项是一列文字时用）：选中打勾，不画圆环。 */
const RadioGroupRow = React.forwardRef<
  React.ElementRef<typeof RadioGroupPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof RadioGroupPrimitive.Item>
>(({ className, children, ...props }, ref) => {
  return (
    <RadioGroupPrimitive.Item
      ref={ref}
      data-slot="radio-group-row"
      className={cn(
        "text-body rounded-control min-h-row-dense flex w-full cursor-pointer items-center gap-2 px-2 text-left outline-none",
        "hover:bg-fill-3 disabled:cursor-not-allowed disabled:opacity-50",
        "focus-visible:outline-ring/50 focus-visible:outline-2 focus-visible:outline-offset-2",
        className,
      )}
      {...props}
    >
      <span className="flex-1">{children}</span>
      <RadioGroupPrimitive.Indicator asChild>
        <Check className="text-primary size-3.5 shrink-0" aria-hidden="true" />
      </RadioGroupPrimitive.Indicator>
    </RadioGroupPrimitive.Item>
  );
});
RadioGroupRow.displayName = "RadioGroupRow";

export { RadioGroup, RadioGroupItem, RadioGroupRow };
