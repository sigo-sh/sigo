import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";

import type { ButtonSize, ButtonVariant } from "@sigla/design-tokens";
import { cn } from "@sigla/uikit/lib/utils";

function LoadingSpinner() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 17 17"
      fill="none"
      className="animate-spin"
    >
      <path
        d="M15.835 8.33533C15.8349 9.91915 15.3334 11.4623 14.4024 12.7436C13.4714 14.0249 12.1587 14.9786 10.6524 15.468C9.14607 15.9573 7.52349 15.9573 6.01719 15.4678C4.5109 14.9784 3.19822 14.0246 2.2673 12.7433C1.33637 11.4619 0.83498 9.91873 0.834991 8.33491C0.835003 6.75108 1.33641 5.20792 2.26736 3.92658C3.19831 2.64524 4.511 1.6915 6.0173 1.20206C7.5236 0.712617 9.14618 0.712594 10.6525 1.202"
        stroke="currentColor"
        strokeWidth="1.67"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

// 实心涨跌 / 结果色面（SIGLA-1572）：字色走 --on-fill（--foreground 随主题翻转，两档都翻到了错的一边）。
// 禁用态 = 品牌色减淡的实心（非 base 的 blanket opacity-50，避免文字对比度被一起压低）：
// 底色减淡到 75%、文字保持满色，并顶掉 base 的 disabled:opacity-50；
// 75% = design-tokens `DISABLED_FILL_ALPHA`；涨跌填充取原色后字对禁用填充不足 3:1，按豁免下限守（闸见 trade-settings contrast.test.ts）
function solidFill(token: string): string {
  return [
    `bg-(--${token}) text-on-fill`,
    `hover:bg-(--${token})/95`,
    `focus-visible:bg-(--${token})/95 focus-visible:ring-4 focus-visible:ring-(--${token})/95`,
    `disabled:bg-(--${token})/75 disabled:opacity-100`,
  ].join(" ");
}

// 词表来自 design-tokens 的类型契约（ADR-0331 §5）：少一个名字即 tsc 红。
const VARIANT_CLASS = {
  // 品牌主操作（--primary 品牌绿，shadcn /90 hover 惯用法）
  primary: "bg-primary text-primary-foreground hover:bg-primary/90",
  // 次级（--secondary，shadcn /80 hover）
  secondary: "bg-fill-2 text-foreground hover:bg-fill-2/80",
  // 描边：shadcn outline 惯用法
  outline: "border border-border text-foreground hover:bg-fill hover:text-foreground",
  // 幽灵：shadcn accent hover 惯用法
  ghost: "text-foreground hover:bg-fill hover:text-foreground",
  // link：shadcn 下划线惯用法，文字色 = 品牌绿
  link: "text-primary underline-offset-4 hover:underline",
  // destructive：shadcn 实心惯用法
  destructive: "bg-destructive text-destructive-foreground hover:bg-destructive/90",
  // 交易方向（Buy / Long · Sell / Short）：涨跌 token，随涨跌配色偏好
  buy: solidFill("long"),
  sell: solidFill("short"),
  // 预测市场 Yes / No：结果色，不随涨跌配色偏好翻转
  outcomeYes: solidFill("outcome-yes"),
  outcomeNo: solidFill("outcome-no"),
} satisfies Record<ButtonVariant, string>;

const SIZE_CLASS = {
  small: "h-6.5 gap-1 px-1.5 py-1 text-label leading-[18px] [&_svg:not([class*='size-'])]:size-4",
  regular: "h-8.5 gap-1 px-2 py-1.5 text-label leading-[18px] [&_svg:not([class*='size-'])]:size-4",
  large: "h-10 gap-2 px-3 text-body leading-[22px] [&_svg:not([class*='size-'])]:size-5",
} satisfies Record<ButtonSize, string>;

// `iconOnly`：方形、无内边距，边长 = 同档高度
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
        disabled={disabled || loading}
        className={cn(buttonVariants({ variant, size, iconOnly, radius, className }))}
        {...props}
      >
        {loading ? <LoadingSpinner /> : leftIcon}
        {children}
        {!loading && rightIcon}
      </button>
    );
  },
);
Button.displayName = "Button";

export { Button, buttonVariants };
