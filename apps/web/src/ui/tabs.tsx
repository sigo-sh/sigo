"use client";

import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Tabs as TabsPrimitive } from "radix-ui";

import { cn } from "./lib/utils.js";

function Tabs({
  className,
  orientation = "horizontal",
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Root>) {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      data-orientation={orientation}
      orientation={orientation}
      className={cn("group/tabs flex gap-2 data-[orientation=horizontal]:flex-col", className)}
      {...props}
    />
  );
}

const tabsListVariants = cva(
  "group/tabs-list inline-flex w-fit items-center justify-center text-muted-foreground group-data-[orientation=vertical]/tabs:h-fit group-data-[orientation=vertical]/tabs:flex-col",
  {
    variants: {
      variant: {
        default: "rounded-control p-[2px] bg-fill-2",
        line: "gap-1 bg-transparent rounded-none",
        big: "gap-8 bg-transparent p-0 rounded-none",
        secondary: "rounded-control p-[2px] bg-fill-2",
        third: "gap-0 bg-transparent p-0 rounded-none",
      },
      size: {
        // sm：紧凑分段控件
        sm: "[&_[data-slot=tabs-trigger]]:px-2 [&_[data-slot=tabs-trigger]]:py-0.5 [&_[data-slot=tabs-trigger]]:text-caption",
        md: "",
        lg: "",
      },
    },
    compoundVariants: [
      {
        variant: "big",
        size: "lg",
        className:
          "[&_[data-slot=tabs-trigger]]:text-display-lg [&_[data-slot=tabs-trigger]]:leading-[40px]",
      },
      {
        variant: "big",
        size: "sm",
        className:
          "gap-4 [&_[data-slot=tabs-trigger]]:text-title-lg [&_[data-slot=tabs-trigger]]:leading-[26px]",
      },
    ],
    defaultVariants: {
      variant: "default",
      size: "lg",
    },
  },
);

function TabsList({
  className,
  variant = "default",
  size = "lg",
  ...props
}: React.ComponentProps<typeof TabsPrimitive.List> & VariantProps<typeof tabsListVariants>) {
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      data-variant={variant}
      data-size={size}
      className={cn(tabsListVariants({ variant, size }), className)}
      {...props}
    />
  );
}

function TabsTrigger({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      className={cn(
        "text-muted-foreground focus-visible:outline-ring rounded-control text-body relative inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 px-3 py-1 whitespace-nowrap transition-all group-data-[orientation=vertical]/tabs:w-full group-data-[orientation=vertical]/tabs:justify-start focus-visible:outline-1 disabled:cursor-not-allowed disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        "data-[state=active]:bg-fill-2 data-[state=active]:text-foreground",
        // line variant
        "group-data-[variant=line]/tabs-list:bg-transparent group-data-[variant=line]/tabs-list:data-[state=active]:bg-transparent",
        // big variant
        "group-data-[variant=big]/tabs-list:data-[state=active]:text-foreground group-data-[variant=big]/tabs-list:rounded-none group-data-[variant=big]/tabs-list:bg-transparent group-data-[variant=big]/tabs-list:px-0 group-data-[variant=big]/tabs-list:py-0 group-data-[variant=big]/tabs-list:font-medium group-data-[variant=big]/tabs-list:data-[state=active]:bg-transparent",
        // secondary variant：胶囊式分段控件
        "group-data-[variant=secondary]/tabs-list:data-[state=active]:bg-background group-data-[variant=secondary]/tabs-list:data-[state=active]:text-foreground group-data-[variant=secondary]/tabs-list:data-[state=active]:border-border group-data-[variant=secondary]/tabs-list:rounded-control group-data-[variant=secondary]/tabs-list:text-body group-data-[variant=secondary]/tabs-list:border group-data-[variant=secondary]/tabs-list:border-transparent group-data-[variant=secondary]/tabs-list:bg-transparent group-data-[variant=secondary]/tabs-list:px-3 group-data-[variant=secondary]/tabs-list:py-1 group-data-[variant=secondary]/tabs-list:font-medium",
        // third variant：小型分段控件
        "group-data-[variant=third]/tabs-list:data-[state=active]:bg-fill-2 group-data-[variant=third]/tabs-list:data-[state=active]:text-foreground group-data-[variant=third]/tabs-list:rounded-control group-data-[variant=third]/tabs-list:text-label group-data-[variant=third]/tabs-list:bg-transparent group-data-[variant=third]/tabs-list:px-2 group-data-[variant=third]/tabs-list:py-1 group-data-[variant=third]/tabs-list:leading-[18px] group-data-[variant=third]/tabs-list:font-medium",
        // line 指示器
        "after:bg-primary after:absolute after:opacity-0 after:transition-opacity group-data-[orientation=horizontal]/tabs:after:inset-x-0 group-data-[orientation=horizontal]/tabs:after:bottom-[-5px] group-data-[orientation=horizontal]/tabs:after:h-0.5 group-data-[orientation=vertical]/tabs:after:inset-y-0 group-data-[orientation=vertical]/tabs:after:-right-1 group-data-[orientation=vertical]/tabs:after:w-0.5 group-data-[variant=line]/tabs-list:data-[state=active]:after:opacity-100",
        className,
      )}
      {...props}
    />
  );
}

function TabsContent({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return (
    <TabsPrimitive.Content
      data-slot="tabs-content"
      className={cn("flex-1 outline-none", className)}
      {...props}
    />
  );
}

export { Tabs, TabsList, TabsTrigger, TabsContent, tabsListVariants };
