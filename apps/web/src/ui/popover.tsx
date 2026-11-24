"use client";

import { Popover as PopoverPrimitive } from "radix-ui";
import * as React from "react";

import {
  OVERLAY_ANIMATION_CLASS,
  overlayContentVariants,
  type OverlayContentVariants,
} from "./lib/overlay-shell.ts";
import { cn } from "./lib/utils.ts";
import { usePortalContainer } from "./portal-container.tsx";

function Popover({ ...props }: React.ComponentProps<typeof PopoverPrimitive.Root>) {
  return <PopoverPrimitive.Root data-slot="popover" {...props} />;
}

function PopoverTrigger({ ...props }: React.ComponentProps<typeof PopoverPrimitive.Trigger>) {
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />;
}

function PopoverArrow({ ...props }: React.ComponentProps<typeof PopoverPrimitive.Arrow>) {
  return <PopoverPrimitive.Arrow data-slot="popover-arrow" {...props} />;
}

/**
 * 浮层自己截断 wheel 冒泡：Radix Dialog 的 RemoveScroll 在 `document` 上监听，
 * portal 到 body 的可滚列表会被它无条件 `preventDefault`，表现为“滚轮不动”。
 * 在浮层根 stopPropagation 即可，没有弹窗时行为不变。
 */
function PopoverContent({
  className,
  align = "center",
  sideOffset = 4,
  variant,
  portalContainer,
  onWheel,
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Content> &
  OverlayContentVariants & {
    portalContainer?: HTMLElement | null | undefined;
  }) {
  const defaultContainer = usePortalContainer();
  return (
    <PopoverPrimitive.Portal container={portalContainer ?? defaultContainer}>
      <PopoverPrimitive.Content
        data-slot="popover-content"
        align={align}
        sideOffset={sideOffset}
        onWheel={(event) => {
          event.stopPropagation();
          onWheel?.(event);
        }}
        className={cn(
          overlayContentVariants({ variant }),
          OVERLAY_ANIMATION_CLASS,
          "max-w-[768px] origin-(--radix-popover-content-transform-origin) overflow-clip",
          className,
        )}
        {...props}
      />
    </PopoverPrimitive.Portal>
  );
}

function PopoverAnchor({ ...props }: React.ComponentProps<typeof PopoverPrimitive.Anchor>) {
  return <PopoverPrimitive.Anchor data-slot="popover-anchor" {...props} />;
}

function PopoverHeader({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="popover-header" className={cn("flex flex-col", className)} {...props} />;
}

function PopoverTitle({ className, ...props }: React.ComponentProps<"h2">) {
  return (
    <div
      data-slot="popover-title"
      className={cn("text-body leading-[22px] font-medium text-popover-foreground", className)}
      {...props}
    />
  );
}

function PopoverDescription({ className, ...props }: React.ComponentProps<"p">) {
  return (
    <p
      data-slot="popover-description"
      className={cn("text-body leading-[22px] text-muted-foreground", className)}
      {...props}
    />
  );
}

export {
  Popover,
  PopoverTrigger,
  PopoverContent,
  PopoverArrow,
  PopoverAnchor,
  PopoverHeader,
  PopoverTitle,
  PopoverDescription,
};
