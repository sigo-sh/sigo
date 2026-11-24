import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";

import type { ButtonSize, ButtonVariant } from "@herdbeat/design-tokens";
import { cn } from "./lib/utils.js";
import { Spinner } from "./spinner.js";

function ButtonSpinner() {
  return <Spinner className="size-4" />;
}

// 词表来自 design-tokens 的类型契约：少一个名字即 tsc 红。
const VARIANT_CLASS = {
  primary: "bg-primary text-primary-foreground hover:bg-primary/90",
  secondary: "bg-fill-2 text-foreground hover:bg-fill-2/80",
  outline: "border border-border text-foreground hover:bg-fill hover:text-foreground",
  ghost: "text-foreground hover:bg-fill hover:text-foreground",
  link: "text-info underline-offset-4 hover:underline",
  destructive: "bg-destructive text-destructive-foreground hover:bg-destructive/90",
} satisfies Record<ButtonVariant, string>;

const SIZE_CLASS = {
  small: "h-6.5 gap-1 px-1.5 py-1 text-label leading-[18px] [&_svg:not([class*='size-'])]:size-4",
  regular: "h-8.5 gap-1 px-2 py-1.5 text-label leading-[18px] [&_svg:not([class*='size-'])]:size-4",
  large: "h-10 gap-2 px-3 text-body leading-[22px] [&_svg:not([class*='size-'])]:size-5",
} satisfies Record<ButtonSize, string>;

const ICON_ONLY_CLASS = {
  small: "size-6.5 p-0",
  regular: "size-8.5 p-0",
  large: "size-10 p-0",
} satisfies Record<ButtonSize, string>;

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center whitespace-nowrap font-medium transition-all outline-none cursor-pointer active:not-aria-[haspopup]:translate-y-px focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] [&_svg]:pointer-events-none [&_svg]:shrink-0 disabled:cursor-not-allowed disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: VARIANT_CLASS,
      size: SIZE_CLASS,
      iconOnly: { true: "", false: "" },
      radius: {
        default: "rounded-control",
        full: "rounded-full",
      },
    },
    compoundVariants: (["small", "regular", "large"] as const satisfies readonly ButtonSize[]).map(
      (size) => ({
        size,
        iconOnly: true,
        className: ICON_ONLY_CLASS[size],
      }),
    ),
    defaultVariants: {
      variant: "secondary",
      size: "regular",
      iconOnly: false,
      radius: "default",
    },
  },
);

const Button = React.forwardRef<
  HTMLButtonElement,
  React.ComponentPropsWithoutRef<"button"> &
    VariantProps<typeof buttonVariants> & {
      asChild?: boolean;
      loading?: boolean;
      leftIcon?: React.ReactNode;
      rightIcon?: React.ReactNode;
    }
>(
  (
    {
      className,
      variant = "secondary",
      size = "regular",
      iconOnly = false,
      radius = "default",
      asChild = false,
      loading = false,
      leftIcon,
      rightIcon,
      disabled,
      children,
      ...props
    },
    ref,
  ) => {
    if (asChild) {
      return (
        <Slot.Root
          ref={ref}
          data-slot="button"
          data-variant={variant}
          data-size={size}
          data-icon-only={iconOnly || undefined}
          className={cn(buttonVariants({ variant, size, iconOnly, radius, className }))}
          {...props}
        >
          {children}
        </Slot.Root>
      );
    }

    return (
      <button
        ref={ref}
        data-slot="button"
        data-variant={variant}
        data-size={size}
        data-icon-only={iconOnly || undefined}
        aria-busy={loading || undefined}
        disabled={disabled || loading}
        className={cn(buttonVariants({ variant, size, iconOnly, radius, className }))}
        {...props}
      >
        {loading ? <ButtonSpinner /> : leftIcon}
        {children}
        {!loading && rightIcon}
      </button>
    );
  },
);
Button.displayName = "Button";

export { Button, buttonVariants };
