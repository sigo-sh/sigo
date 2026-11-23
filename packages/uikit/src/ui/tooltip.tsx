"use client";

import * as React from "react";
import { Tooltip as TooltipPrimitive } from "radix-ui";

import { useIsMobile } from "@sigla/uikit/hooks/use-mobile";
import { cn } from "@sigla/uikit/lib/utils";
import { usePortalContainer } from "@sigla/uikit/ui/portal-container";

function TooltipProvider({
  delayDuration = 0,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
  return (
    <TooltipPrimitive.Provider
      data-slot="tooltip-provider"
      delayDuration={delayDuration}
      {...props}
    />
  );
}

const TouchableContext = React.createContext<{
  isTouchable: boolean;
  toggle: (() => void) | undefined;
}>({ isTouchable: false, toggle: undefined });

type TooltipRootProps = React.ComponentProps<typeof TooltipPrimitive.Root>;
type TooltipContentPrimitiveProps = React.ComponentProps<typeof TooltipPrimitive.Content>;
type TooltipSide = NonNullable<TooltipContentPrimitiveProps["side"]>;
type TooltipAlign = NonNullable<TooltipContentPrimitiveProps["align"]>;

type TooltipContentProps = TooltipContentPrimitiveProps & {
  color?: "default" | "inverted";
  showArrow?: boolean;
  arrowClassName?: string;
};

type TooltipShortcutProps = {
  title?: React.ReactNode;
  content?: React.ReactNode;
  placement?: TooltipSide;
  side?: TooltipSide;
  align?: TooltipAlign;
  className?: string;
  arrow?: boolean;
  showArrow?: boolean;
  arrowClassName?: string;
  contentProps?: Omit<TooltipContentProps, "children">;
  disabled?: boolean;
};

type TooltipProps = TooltipRootProps & TooltipShortcutProps;
type TooltipShortcutContentProps = Omit<TooltipContentProps, "children">;

const tooltipShortcutContentClassName = "max-w-[300px] whitespace-pre-wrap";

function hasRenderableTooltipContent(content: React.ReactNode): boolean {
  if (content === undefined) return false;
  if (content === null) return false;
  if (content === false) return false;
  if (content === "") return false;
  return true;
}

function Tooltip({
  children,
  title,
  content,
  placement,
  side,
  align = "center",
  className,
  arrow,
  showArrow,
  arrowClassName,
  contentProps,
  disabled = false,
  open,
  onOpenChange,
  delayDuration,
  ...props
}: TooltipProps) {
  const isMobile = useIsMobile();
  const [touchOpen, setTouchOpen] = React.useState(false);
  const [shortcutOpen, setShortcutOpen] = React.useState(false);

  const hasShortcutProps = title !== undefined || content !== undefined;
  if (hasShortcutProps) {
    let tooltipContent = content;
    if (tooltipContent === undefined) {
      tooltipContent = title;
    }

    let resolvedSide: TooltipSide = "bottom";
    if (placement) {
      resolvedSide = placement;
    }
    if (side) {
      resolvedSide = side;
    }

    let resolvedShowArrow = true;
    if (typeof arrow === "boolean") {
      resolvedShowArrow = arrow;
    }
    if (typeof showArrow === "boolean") {
      resolvedShowArrow = showArrow;
    }

    let resolvedDelayDuration = 300;
    if (typeof delayDuration === "number") {
      resolvedDelayDuration = delayDuration;
    }
    if (isMobile) {
      resolvedDelayDuration = 0;
    }

    let rootOpen = shortcutOpen;
    if (open !== undefined) {
      rootOpen = open;
    }
    if (disabled) {
      rootOpen = false;
    }

    const handleOpenChange = (value: boolean) => {
      setShortcutOpen(value);
      onOpenChange?.(value);
    };

    const handleToggle = () => {
      setShortcutOpen((value) => !value);
    };

    let resolvedContentProps: TooltipShortcutContentProps = {};
    if (contentProps) {
      resolvedContentProps = contentProps;
    }

    const {
      className: contentClassName,
      onMouseEnter,
      onMouseLeave,
      side: contentSide,
      align: contentAlign,
      showArrow: contentShowArrow,
      arrowClassName: contentArrowClassName,
      ...restContentProps
    } = resolvedContentProps;

    let finalSide = resolvedSide;
    if (contentSide) {
      finalSide = contentSide;
    }

    let finalAlign = align;
    if (contentAlign) {
      finalAlign = contentAlign;
    }

    let finalShowArrow = resolvedShowArrow;
    if (typeof contentShowArrow === "boolean") {
      finalShowArrow = contentShowArrow;
    }

    let finalArrowClassName = arrowClassName;
    if (contentArrowClassName) {
      finalArrowClassName = contentArrowClassName;
    }

    // 用 mouseenter/mouseleave（不冒泡），避免 content 内部子元素间移动时
    // mouseover/mouseout 冒泡到 content 容器导致 open 状态反复 toggle 引起闪烁。
    const handleContentMouseEnter: TooltipContentPrimitiveProps["onMouseEnter"] = (event) => {
      setShortcutOpen(true);
      onMouseEnter?.(event);
    };

    const handleContentMouseLeave: TooltipContentPrimitiveProps["onMouseLeave"] = (event) => {
      setShortcutOpen(false);
      onMouseLeave?.(event);
    };

    return (
      <TooltipPrimitive.Root
        data-slot="tooltip"
        {...props}
        open={rootOpen}
        onOpenChange={handleOpenChange}
        delayDuration={resolvedDelayDuration}
      >
        <TouchableContext.Provider value={{ isTouchable: isMobile, toggle: handleToggle }}>
          <TooltipTrigger asChild>{children}</TooltipTrigger>
          {hasRenderableTooltipContent(tooltipContent) && (
            <TooltipContent
              {...(finalSide !== undefined && { side: finalSide })}
              {...(finalAlign !== undefined && { align: finalAlign })}
              showArrow={finalShowArrow}
              {...(finalArrowClassName !== undefined && { arrowClassName: finalArrowClassName })}
              className={cn(tooltipShortcutContentClassName, className, contentClassName)}
              onMouseEnter={handleContentMouseEnter}
              onMouseLeave={handleContentMouseLeave}
              {...restContentProps}
            >
              {tooltipContent}
            </TooltipContent>
          )}
        </TouchableContext.Provider>
      </TooltipPrimitive.Root>
    );
  }

  if (isMobile) {
    let mobileOpen = touchOpen;
    if (open !== undefined) {
      mobileOpen = open;
    }

    return (
      <TooltipPrimitive.Root
        data-slot="tooltip"
        {...props}
        open={mobileOpen}
        {...(onOpenChange !== undefined && { onOpenChange })}
        delayDuration={0}
      >
        <TouchableContext.Provider
          value={{ isTouchable: true, toggle: () => setTouchOpen((v) => !v) }}
        >
          {children}
        </TouchableContext.Provider>
      </TooltipPrimitive.Root>
    );
  }

  return (
    <TooltipPrimitive.Root
      data-slot="tooltip"
      {...props}
      {...(open !== undefined && { open })}
      {...(onOpenChange !== undefined && { onOpenChange })}
      {...(delayDuration !== undefined && { delayDuration })}
    >
      <TouchableContext.Provider value={{ isTouchable: false, toggle: undefined }}>
        {children}
      </TouchableContext.Provider>
    </TooltipPrimitive.Root>
  );
}

function TooltipTrigger({
  onClick,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Trigger>) {
  const { isTouchable, toggle } = React.useContext(TouchableContext);
  let triggerOnClick = onClick;
  if (isTouchable) {
    triggerOnClick = (event) => {
      toggle?.();
      onClick?.(event);
    };
  }

  return (
    <TooltipPrimitive.Trigger data-slot="tooltip-trigger" onClick={triggerOnClick} {...props} />
  );
}

const tooltipColorMap = {
  default: {
    content: "bg-tooltip text-tooltip-foreground border-tooltip-foreground/10",
    arrow: "bg-tooltip fill-tooltip border-tooltip-foreground/10 border-r border-b",
  },
  inverted: {
    content: "bg-foreground text-background border-transparent",
    arrow: "bg-foreground fill-foreground",
  },
} as const;

const TooltipContent = React.forwardRef<
  React.ElementRef<typeof TooltipPrimitive.Content>,
  TooltipContentProps
>(function TooltipContent(
  {
    className,
    sideOffset = 0,
    color = "default",
    showArrow = true,
    arrowClassName,
    children,
    ...props
  },
  ref,
) {
  const colors = tooltipColorMap[color];
  const defaultContainer = usePortalContainer();
  return (
    <TooltipPrimitive.Portal container={defaultContainer}>
      <TooltipPrimitive.Content
        ref={ref}
        data-slot="tooltip-content"
        sideOffset={sideOffset}
        className={cn(
          "animate-in fade-in-0 zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 shadow-overlay rounded-container text-label z-(--z-tooltip) w-fit origin-(--radix-tooltip-content-transform-origin) border px-3 py-2 leading-5 has-[[data-slot=tooltip-title]]:flex has-[[data-slot=tooltip-title]]:w-[320px] has-[[data-slot=tooltip-title]]:flex-col has-[[data-slot=tooltip-title]]:gap-1 has-[[data-slot=tooltip-title]]:p-3",
          colors.content,
          className,
        )}
        {...props}
      >
        {children}
        {showArrow && (
          <TooltipPrimitive.Arrow
            className={cn(
              "rounded-control z-(--z-tooltip) size-2.5 -translate-y-1/2 rotate-45",
              colors.arrow,
              arrowClassName,
            )}
          />
        )}
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  );
});

function TooltipTitle({ className, ...props }: React.ComponentProps<"p">) {
  return (
    <p
      data-slot="tooltip-title"
      className={cn("text-body leading-[22px] font-medium", className)}
      {...props}
    />
  );
}

function TooltipDescription({ className, ...props }: React.ComponentProps<"p">) {
  return (
    <p
      data-slot="tooltip-description"
      className={cn("text-label leading-[18px] font-medium text-current/70", className)}
      {...props}
    />
  );
}

export {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
  TooltipProvider,
  TooltipTitle,
  TooltipDescription,
};
