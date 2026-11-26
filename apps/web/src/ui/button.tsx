import type { ButtonSize, ButtonVariant } from "@sigo/design-tokens";
import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";

import { cn } from "./lib/utils.ts";
import { Spinner } from "./spinner.tsx";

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

// web 额外的品牌强调按钮（靛蓝实底）。只在 web 壳用，暂不进跨端词表；mobile 需要时再把
// `accent` 加进 design-tokens 的 BUTTON_VARIANTS。
const WEB_VARIANT_CLASS = {
  ...VARIANT_CLASS,
  accent: "bg-accent text-accent-foreground hover:bg-accent/90",
};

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
  "inline-flex shrink-0 cursor-pointer items-center justify-center font-medium whitespace-nowrap transition-all outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: WEB_VARIANT_CLASS,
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
      loading = false,
      leftIcon,
      rightIcon,
      disabled,
      children,
      ...props
    },
    ref,
  ) => {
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
