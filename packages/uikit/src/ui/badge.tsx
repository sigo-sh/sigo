import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";

import { cn } from "@sigla/uikit/lib/utils";

const badgeVariants = cva(
  "inline-flex w-fit shrink-0 items-center justify-center font-medium whitespace-nowrap overflow-hidden border border-transparent [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      size: {
        sm: "px-2 py-0.5 text-label leading-[18px] gap-0.5 [&_svg:not([class*='size-'])]:size-3",
        md: "px-2.5 py-0.5 text-body leading-[22px] gap-1 [&_svg:not([class*='size-'])]:size-3",
        lg: "px-3 py-[3px] text-body leading-[22px] gap-1 [&_svg:not([class*='size-'])]:size-3",
      },
      rounded: {
        default: "",
        full: "rounded-full",
      },
    },
    compoundVariants: [
      { rounded: "default", size: "sm", className: "rounded-control" },
      { rounded: "default", size: "md", className: "rounded-control" },
      { rounded: "default", size: "lg", className: "rounded-control" },
    ],
    defaultVariants: {
      size: "sm",
      rounded: "default",
    },
  },
);

// variant × color 组合样式映射
const variantColorStyles: Record<string, Record<string, string>> = {
  default: {
    default: "bg-foreground/20 text-foreground",
    brand: "bg-primary/20 text-primary",
    orange: "bg-warning/20 text-warning",
    green: "bg-success/20 text-success",
    blue: "bg-info/20 text-info",
    red: "bg-destructive/20 text-destructive",
  },
  secondary: {
    default: "bg-fill-2 border-border text-foreground",
    brand: "bg-primary/20 border-primary text-primary",
    orange: "bg-warning/20 border-warning text-warning",
    green: "bg-success/20 border-success text-success",
    blue: "bg-info/20 border-info text-info",
    red: "bg-destructive/20 border-destructive text-destructive",
  },
  outline: {
    default: "border-border text-foreground",
    brand: "border-primary text-primary",
    orange: "border-warning text-warning",
    green: "border-success text-success",
    blue: "border-info text-info",
    red: "border-destructive text-destructive",
  },
};

type BadgeVariant = "default" | "secondary" | "outline";
type BadgeColor = "default" | "brand" | "orange" | "green" | "blue" | "red";

function Badge({
  className,
  variant = "default",
  color = "default",
  size = "sm",
  rounded = "default",
  leftIcon,
  rightIcon,
  asChild = false,
  children,
  ...props
}: React.ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & {
    variant?: BadgeVariant;
    color?: BadgeColor;
    asChild?: boolean;
    leftIcon?: React.ReactNode;
    rightIcon?: React.ReactNode;
  }) {
  const variantColorClass = variantColorStyles[variant]?.[color] ?? "";

  if (asChild) {
    return (
      <Slot.Root
        data-slot="badge"
        data-variant={variant}
        data-color={color}
        className={cn(badgeVariants({ size, rounded }), variantColorClass, className)}
        {...props}
      >
        {children}
      </Slot.Root>
    );
  }

  return (
    <span
      data-slot="badge"
      data-variant={variant}
      data-color={color}
      className={cn(badgeVariants({ size, rounded }), variantColorClass, className)}
      {...props}
    >
      {leftIcon}
      {children}
      {rightIcon}
    </span>
  );
}

export { Badge, badgeVariants };
