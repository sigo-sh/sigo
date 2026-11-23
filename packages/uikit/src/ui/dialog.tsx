import * as React from "react";
import { XIcon } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";

import { useCloseDialogOnRouteChange } from "@sigla/uikit/hooks/use-close-dialog-on-route-change";
import { useDraggable } from "@sigla/uikit/hooks/use-draggable";
import { useIsMobile } from "@sigla/uikit/hooks/use-mobile";
import { keepOpenOnToastInteraction } from "@sigla/uikit/lib/toast-layer";
import { cn } from "@sigla/uikit/lib/utils";
import { Button } from "@sigla/uikit/ui/button";
import { portalScopeId, usePortalContainer } from "@sigla/uikit/ui/portal-container";

import { modalStackStore } from "./modal-stack-store";

const DraggableContext = React.createContext(false);

// ==================== 宽度档位（ADR-0166） ====================

/**
 * 桌面端（≥ sm）弹窗宽度档位——全仓弹窗宽度只认这几档，调用点禁传 `max-w-*` / `w-*`（lint 闸）。
 * - `sm` 420px：单任务窄弹窗（扫码登录，稿 web-login）
 * - `default` 480px：表单 / 确认 / 详情类，绝大多数弹窗
 * - `lg` 560px：内容自带多列（TP/SL 双栏、分享卡、明细表）
 * - `xl` 720px：宽表格
 * 移动端恒为底部 sheet 撑满宽度，档位不生效。
 */
type DialogSize = "sm" | "default" | "lg" | "xl";

const DIALOG_SIZE_CLASS: Record<DialogSize, string> = {
  sm: "sm:max-w-105",
  default: "sm:max-w-120",
  lg: "sm:max-w-140",
  xl: "sm:max-w-180",
};

// ==================== 弹窗栈 ====================

const useModalStack = (): readonly string[] => {
  return React.useSyncExternalStore(
    modalStackStore.subscribe,
    modalStackStore.getSnapshot,
    modalStackStore.getServerSnapshot,
  );
};

// ==================== Dialog 根组件 ====================

function Dialog({
  closeOnRouteChange = true,
  defaultOpen,
  open: openProp,
  onOpenChange,
  ...props
}: Omit<React.ComponentProps<typeof DialogPrimitive.Root>, "onOpenChange"> & {
  closeOnRouteChange?: boolean;
  // Radix 的 onOpenChange 是方法签名（method shorthand），解构会触发 unbound-method；
  // 重声明为箭头属性签名（this: void），语义与运行时不变
  onOpenChange?: (open: boolean) => void;
}) {
  const isControlled = openProp !== undefined;
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(Boolean(defaultOpen));
  let open = uncontrolledOpen;

  if (isControlled) {
    open = openProp;
  }

  const handleOpenChange = React.useCallback(
    (value: boolean) => {
      if (!isControlled) {
        setUncontrolledOpen(value);
      }
      onOpenChange?.(value);
    },
    [isControlled, onOpenChange],
  );

  useCloseDialogOnRouteChange(closeOnRouteChange && open, handleOpenChange);

  return (
    <DialogPrimitive.Root
      data-slot="dialog"
      open={open}
      onOpenChange={handleOpenChange}
      {...props}
    />
  );
}

function DialogTrigger({ ...props }: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

function DialogPortal({
  container,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  const defaultContainer = usePortalContainer();
  return (
    <DialogPrimitive.Portal
      data-slot="dialog-portal"
      container={container ?? defaultContainer}
      {...props}
    />
  );
}

function DialogClose({ ...props }: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />;
}

// forwardRef 确保 DialogPortal 内部的 Presence 能获取到 Overlay 的 DOM 元素 ref，
// 从而正确检测退出动画、延迟卸载，避免 RemoveScroll 被提前移除导致滚动条抖动
const DialogOverlay = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Overlay>,
  React.ComponentProps<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => {
  return (
    <DialogPrimitive.Overlay
      ref={ref}
      data-slot="dialog-overlay"
      className={cn(
        "data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 fixed inset-0 z-(--z-modal) bg-black/50",
        className,
      )}
      {...props}
    />
  );
});
DialogOverlay.displayName = "DialogOverlay";

type DialogContentProps = React.ComponentProps<typeof DialogPrimitive.Content> & {
  close?: boolean;
  showCloseButton?: boolean;
  draggable?: boolean;
  overlay?: boolean;
  zIndex?: number;
  portalContainer?: HTMLElement | null;
  /**
   * 桌面端垂直锚点。`center`（默认）上下居中；`top` 顶边钉在视口 12vh 处、只向下伸缩——
   * 内容高度会随交互变化的弹窗（如切换资产的充提弹窗）用它，避免顶部控件随高度变化跳动。
   * 移动端恒为底部 sheet，不受影响。
   */
  anchor?: "center" | "top";
  /** 桌面端宽度档位，见 `DIALOG_SIZE_CLASS`。 */
  size?: DialogSize;
};

type DialogTitleProps = React.ComponentProps<typeof DialogPrimitive.Title> & {
  draggable?: boolean;
};

const DialogContent = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Content>,
  DialogContentProps
>(function DialogContent(
  {
    className,
    style,
    children,
    close,
    showCloseButton,
    draggable = true,
    overlay = true,
    zIndex,
    portalContainer,
    anchor = "center",
    size = "default",
    onInteractOutside,
    ...props
  },
  ref,
) {
  const instanceId = React.useId();
  // 弹窗栈按 portal 挂载点分栈：同一挂载点内才有「栈顶」之说（默认 body = 全站一栈，行为不变）
  const defaultPortalContainer = usePortalContainer();
  const scope = portalScopeId(portalContainer ?? defaultPortalContainer);
  const stackKey = `${scope}|${instanceId}`;
  const stack = useModalStack().filter((id) => id.startsWith(`${scope}|`));
  const [mounted, setMounted] = React.useState(false);
  const unregisterRef = React.useRef<(() => void) | null>(null);

  const isMobile = useIsMobile();
  const isDraggable = draggable && !isMobile;
  const { contentRef } = useDraggable(isDraggable);

  // 弹窗栈注册
  const setContentRef = React.useCallback(
    (node: HTMLDivElement | null) => {
      if (typeof contentRef === "function") contentRef(node);
      if (typeof ref === "function") {
        ref(node);
      } else if (ref) {
        ref.current = node;
      }
      setMounted(!!node);
    },
    [contentRef, ref],
  );

  React.useEffect(() => {
    if (mounted) {
      unregisterRef.current = modalStackStore.register(stackKey);
    } else if (unregisterRef.current) {
      unregisterRef.current();
      unregisterRef.current = null;
    }
    return () => {
      if (unregisterRef.current) {
        unregisterRef.current();
        unregisterRef.current = null;
      }
    };
  }, [mounted, stackKey]);

  const isTopmost = stack[stack.length - 1] === stackKey;
  // 层级读 `--z-modal` 刻度（ADR-0128 决策 5），不再写死 50/60：内联 style 天然赢过 className，
  // 若这里留字面量，弹窗就永远读不到刻度，`z-(--z-modal)` 那个类等于死码。
  // 栈顶弹窗坐刻度本身，被压住的下一层退 10，遮罩再退 1——值是 CSS 变量，故用 calc 不用减法。
  let computedZIndex: number | string = "calc(var(--z-modal) - 10)";
  if (isTopmost) {
    computedZIndex = "var(--z-modal)";
  }
  let overlayZIndex: number | string = "calc(var(--z-modal) - 1)";
  if (typeof zIndex === "number") {
    computedZIndex = zIndex;
    overlayZIndex = Math.max(0, zIndex - 1);
  }
  const wrapperStyle: React.CSSProperties = { zIndex: computedZIndex };
  let contentStyle: React.CSSProperties = { zIndex: computedZIndex };
  if (style) {
    contentStyle = { ...style, zIndex: computedZIndex };
  }

  let overlayEl: React.ReactNode = null;
  if (overlay && isTopmost) {
    overlayEl = <DialogOverlay style={{ zIndex: overlayZIndex }} />;
  }

  let shouldShowCloseButton = true;
  if (typeof close === "boolean") {
    shouldShowCloseButton = close;
  }
  if (typeof showCloseButton === "boolean") {
    shouldShowCloseButton = showCloseButton;
  }

  let closeButtonEl: React.ReactNode = null;
  if (shouldShowCloseButton) {
    closeButtonEl = (
      <DialogPrimitive.Close
        data-slot="dialog-close"
        className="data-[state=open]:bg-fill text-muted-foreground rounded-control absolute top-5.75 right-5.75 cursor-pointer opacity-70 transition-opacity hover:opacity-100 focus:outline-hidden disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-5"
      >
        <XIcon />
        <span className="sr-only">Close</span>
      </DialogPrimitive.Close>
    );
  }

  let headerCloseOffsetClassName = "";
  let responsiveHeaderCloseOffsetClassName = "";
  if (shouldShowCloseButton) {
    headerCloseOffsetClassName = "sm:[&_[data-slot=dialog-header]]:mr-7";
    responsiveHeaderCloseOffsetClassName =
      "sm:[&_[data-slot=dialog-header]]:mr-7 max-sm:[&_[data-slot=dialog-header]]:mx-7";
  }

  // 桌面端拖拽模式：用 flex 居中容器 + JS transform 控制偏移
  if (isDraggable) {
    return (
      <DialogPortal data-slot="dialog-portal" container={portalContainer ?? undefined}>
        {overlayEl}
        <div
          className={cn(
            "fixed inset-0 flex justify-center",
            anchor === "top" ? "items-start pt-[12vh]" : "items-center",
          )}
          style={wrapperStyle}
        >
          <DialogPrimitive.Content
            ref={setContentRef}
            data-slot="dialog-content"
            style={style}
            className={cn(
              "border-overlay-ring bg-modal text-foreground relative grid w-full gap-3 border p-5 shadow-lg outline-none [&>[data-slot=scroll-area]]:-mx-5 [&>[data-slot=scroll-area]]:px-5",
              "sm:rounded-surface",
              DIALOG_SIZE_CLASS[size],
              "data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0",
              headerCloseOffsetClassName,
              className,
            )}
            {...props}
            onInteractOutside={keepOpenOnToastInteraction(onInteractOutside)}
          >
            <DraggableContext.Provider value={true}>{children}</DraggableContext.Provider>
            {closeButtonEl}
          </DialogPrimitive.Content>
        </div>
      </DialogPortal>
    );
  }

  // 默认模式：移动端底部弹出 / 桌面端居中
  return (
    <DialogPortal data-slot="dialog-portal" container={portalContainer ?? undefined}>
      {overlayEl}
      <DialogPrimitive.Content
        ref={setContentRef}
        data-slot="dialog-content"
        className={cn(
          // 基础样式
          "border-overlay-ring bg-modal text-foreground fixed grid w-full gap-3 border p-5 shadow-lg duration-200 outline-none [&>[data-slot=scroll-area]]:-mx-5 [&>[data-slot=scroll-area]]:px-5",
          // 移动端：底部弹出，从下到上动画
          "max-sm:data-[state=closed]:animate-out max-sm:data-[state=closed]:fade-out-0 max-sm:data-[state=closed]:slide-out-to-bottom max-sm:data-[state=open]:animate-in max-sm:data-[state=open]:fade-in-0 max-sm:data-[state=open]:slide-in-from-bottom max-sm:rounded-t-surface max-sm:inset-x-0 max-sm:bottom-0",
          // 桌面端：居中弹出，缩放动画
          "sm:data-[state=closed]:animate-out sm:data-[state=closed]:fade-out-0 sm:data-[state=closed]:zoom-out-95 sm:data-[state=open]:animate-in sm:data-[state=open]:fade-in-0 sm:data-[state=open]:zoom-in-95 sm:rounded-surface sm:left-[50%] sm:translate-x-[-50%]",
          DIALOG_SIZE_CLASS[size],
          anchor === "top" ? "sm:top-[12vh]" : "sm:top-[50%] sm:translate-y-[-50%]",
          responsiveHeaderCloseOffsetClassName,
          className,
        )}
        style={contentStyle}
        {...props}
        onInteractOutside={keepOpenOnToastInteraction(onInteractOutside)}
      >
        {children}
        {closeButtonEl}
      </DialogPrimitive.Content>
    </DialogPortal>
  );
});

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  const isDraggable = React.useContext(DraggableContext);
  return (
    <div
      data-slot="dialog-header"
      className={cn(
        "mb-1.5 flex flex-col gap-2 text-center sm:text-left",
        isDraggable && "cursor-move select-none",
        className,
      )}
      {...props}
    />
  );
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean;
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "[&>button]:rounded-surface [&>button]:text-body-lg mt-1.5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end [&>button]:h-10 [&>button]:flex-1 [&>button]:px-3 [&>button]:leading-[22px]",
        className,
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close asChild>
          <Button variant="outline">Close</Button>
        </DialogPrimitive.Close>
      )}
    </div>
  );
}

function DialogTitle({ className, draggable = true, ...props }: DialogTitleProps) {
  let dragTrigger: string | undefined;
  let draggableClassName = "";
  if (draggable) {
    dragTrigger = "";
    draggableClassName = "cursor-move select-none";
  }

  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      data-drag-trigger={dragTrigger}
      className={cn(
        "text-foreground text-title-lg leading-6.5 font-medium",
        draggableClassName,
        className,
      )}
      {...props}
    />
  );
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn("text-muted-foreground text-body-lg", className)}
      {...props}
    />
  );
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
};

export type { DialogContentProps, DialogSize, DialogTitleProps };
