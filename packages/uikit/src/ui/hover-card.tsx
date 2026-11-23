"use client";

import * as React from "react";
import { HoverCard as HoverCardPrimitive } from "radix-ui";

import { OVERLAY_ANIMATION_CLASS, overlayContentVariants } from "@sigla/uikit/lib/overlay-shell";
import { cn } from "@sigla/uikit/lib/utils";
import { usePortalContainer } from "@sigla/uikit/ui/portal-container";

function HoverCard({ ...props }: React.ComponentProps<typeof HoverCardPrimitive.Root>) {
  return <HoverCardPrimitive.Root data-slot="hover-card" {...props} />;
}

function HoverCardTrigger({ ...props }: React.ComponentProps<typeof HoverCardPrimitive.Trigger>) {
  return <HoverCardPrimitive.Trigger data-slot="hover-card-trigger" {...props} />;
}

function HoverCardContent({
  className,
  align = "center",
  sideOffset = 4,
  ...props
}: React.ComponentProps<typeof HoverCardPrimitive.Content>) {
  const defaultContainer = usePortalContainer();
  return (
    <HoverCardPrimitive.Portal data-slot="hover-card-portal" container={defaultContainer}>
      <HoverCardPrimitive.Content
        data-slot="hover-card-content"
        align={align}
        sideOffset={sideOffset}
        className={cn(
          // hover-card 是「悬停展开的信息卡」，不是菜单 → 走面板档
          overlayContentVariants({ variant: "panel" }),
          OVERLAY_ANIMATION_CLASS,
          "w-64 origin-(--radix-hover-card-content-transform-origin)",
          className,
        )}
        {...props}
      />
    </HoverCardPrimitive.Portal>
  );
}

export { HoverCard, HoverCardTrigger, HoverCardContent };
