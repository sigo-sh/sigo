import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Toggle as TogglePrimitive } from "radix-ui";

import { cn } from "@sigla/uikit/lib/utils";

const toggleVariants = cva(
  "inline-flex w-fit shrink-0 items-center justify-center whitespace-nowrap font-medium outline-none cursor-pointer transition-colors [&_svg]:pointer-events-none [&_svg]:shrink-0 disabled:cursor-not-allowed disabled:pointer-events-none",
  {
    variants: {
      variant: {
        default: [
          "text-foreground",
          "hover:bg-fill hover:text-foreground",
          "data-[state=on]:bg-fill",
          "disabled:text-muted-foreground disabled:bg-transparent data-[state=on]:disabled:bg-transparent",
        ],
        outline: [
          "border border-input text-foreground",
          "hover:bg-fill hover:text-foreground",
          "data-[state=on]:bg-fill",
          "disabled:border-border disabled:text-muted-foreground disabled:bg-transparent data-[state=on]:disabled:bg-transparent",
        ],
        text: [
          "text-muted-foreground",
          "hover:text-foreground",
          "data-[state=on]:text-primary data-[state=on]:font-semibold",
          "disabled:text-muted-foreground",
        ],
      },
      size: {
        sm: "h-[26px] gap-1 px-1.5 py-1 text-label leading-[18px] rounded-control [&_svg:not([class*='size-'])]:size-4",
        default:
          "h-[34px] gap-1.5 px-2 py-1.5 text-body leading-[22px] rounded-control [&_svg:not([class*='size-'])]:size-5",
        lg: "h-10 gap-2 px-3 py-[9px] text-body leading-[22px] rounded-control [&_svg:not([class*='size-'])]:size-5",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

type ToggleProps = Omit<
  React.ComponentPropsWithoutRef<typeof TogglePrimitive.Root>,
  "children" | "pressed" | "defaultPressed"
> &
  VariantProps<typeof toggleVariants> & {
    /** 是否选中（受控） */
    checked?: boolean;
    /** 默认是否选中（非受控） */
    defaultChecked?: boolean;
    /** 选中状态变化回调 */
    onCheckedChange?: (checked: boolean) => void;
    /** 图标 */
    iconInstance?: React.ReactNode;
    /** 文字标签，为空时为纯 icon 模式 */
    label?: React.ReactNode;
  };

const Toggle = React.forwardRef<React.ElementRef<typeof TogglePrimitive.Root>, ToggleProps>(
  (
    {
      className,
      variant,
      size,
      checked,
      defaultChecked,
      onCheckedChange,
      iconInstance,
      label,
      ...props
    },
    ref,
  ) => {
    return (
      <TogglePrimitive.Root
        ref={ref}
        data-slot="toggle"
        {...(checked !== undefined && { pressed: checked })}
        {...(defaultChecked !== undefined && { defaultPressed: defaultChecked })}
        {...(onCheckedChange !== undefined && { onPressedChange: onCheckedChange })}
        className={cn(
          toggleVariants({ variant, size }),
          !label && "hover:bg-transparent data-[state=on]:bg-transparent",
          className,
        )}
        {...props}
      >
        {iconInstance}
        {label}
      </TogglePrimitive.Root>
    );
  },
);
Toggle.displayName = "Toggle";

export { Toggle, toggleVariants };
