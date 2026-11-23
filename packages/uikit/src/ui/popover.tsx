"use client";

import * as React from "react";
import { Popover as PopoverPrimitive } from "radix-ui";

import {
  OVERLAY_ANIMATION_CLASS,
  overlayContentVariants,
  type OverlayContentVariants,
} from "@sigla/uikit/lib/overlay-shell";
import { cn } from "@sigla/uikit/lib/utils";
import { usePortalContainer } from "@sigla/uikit/ui/portal-container";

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
 * 🔴 **浮层必须自己截断 wheel 的冒泡，否则「弹窗内的可滚列表」滚不动。**
 *
 * Radix Dialog 把 `RemoveScroll` 挂在 **Overlay** 上，只把 `DialogContent` 注册为 shard
 * （`react-dialog`：`<RemoveScroll as={Slot} allowPinchZoom shards={[context.contentRef]}>`）。
 * 而 `react-remove-scroll` 在 **`document`** 上挂了个非-passive 的 wheel 监听，对任何**不在 shard 内**
 * 的 target 无条件 `preventDefault()`：
 *
 *     const shouldStop = shardNodes.length > 0 ? shouldCancelEvent(…) : !noIsolation;
 *
 * 而 `noIsolation` **不在** `RemoveScroll.defaultProps`（只有 `enabled`/`removeScrollBar`/`inert`）、
 * Radix 也没传 ⇒ `!undefined === true` ⇒ 恒 `preventDefault`。`PopoverContent` 被 Portal 送到
 * `document.body`，正好落在 shard 外。
 *
 * ⚠️ **这个 bug 极能潜伏**：列表 DOM 上一直是可滚的（`overflow-y-auto` 在），键盘 ↑↓ 与拖滚动条也照常
 * ——**唯独滚轮死**。它只在列表长到溢出时才看得见（充值弹窗 137 个 token 是第一个够长的）。
 *
 * 截断为什么够：那个杀手监听在 `document` 的**冒泡阶段**（`nonPassive = { passive: false }`，无 capture），
 * 而 React 会给 portal 容器 `document.body` 也挂委托监听（react-dom `HostPortal` →
 * `listenToAllSupportedEvents(containerInfo)`），body 在 `document` **之下** ⇒ 事件根本到不了 document。
 * `stopPropagation` 只拦监听、不拦默认行为 ⇒ **没有弹窗时行为一字不变**（浮层不可滚时照旧滚背后的页面）；
 * 有弹窗时背景已被 `RemoveScrollBar` 的 `overflow:hidden` 锁住，也不会漏滚。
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
      className={cn("text-popover-foreground text-body leading-[22px] font-medium", className)}
      {...props}
    />
  );
}

function PopoverDescription({ className, ...props }: React.ComponentProps<"p">) {
  return (
    <p
      data-slot="popover-description"
      className={cn("text-muted-foreground text-body leading-[22px]", className)}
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
