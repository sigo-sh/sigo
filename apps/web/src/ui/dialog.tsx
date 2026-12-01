import { XIcon } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import * as React from "react";

import { buttonVariants } from "./button.tsx";
import { useCloseDialogOnRouteChange } from "./hooks/use-close-dialog-on-route-change.ts";
import { keepOpenOnToastInteraction } from "./lib/toast-layer.ts";
import { cn } from "./lib/utils.ts";
import { modalStackStore } from "./modal-stack-store.ts";
import { portalScopeId, usePortalContainer } from "./portal-container.tsx";

// ==================== 宽度档位 ====================

/**
 * 桌面端（≥ sm）弹窗宽度档位；调用点不再传 `max-w-*` / `w-*`。
 * - `sm` 420px：单任务窄弹窗
 * - `default` 480px：表单 / 确认 / 详情
 * - `lg` 560px：内容自带多列
 * - `xl` 720px：宽表格
 * - `palette` 640px：命令面板（DeskPalette）
 * 移动端恒为底部 sheet 撑满宽度，档位不生效。
 */
type DialogSize = "sm" | "default" | "lg" | "xl" | "palette";

const DIALOG_SIZE_CLASS: Record<DialogSize, string> = {
  sm: "sm:max-w-105",
  default: "sm:max-w-120",
  lg: "sm:max-w-140",
  xl: "sm:max-w-180",
  palette: "sm:max-w-160",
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
  // Radix 的 onOpenChange 是方法签名，重声明为箭头属性以避开 unbound-method。
  onOpenChange?: (open: boolean) => void;
}) {
  const isControlled = openProp !== undefined;
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(Boolean(defaultOpen));
  let open = uncontrolledOpen;

  if (isControlled) {
    open = openProp;
  }

  function handleOpenChange(value: boolean) {
    if (!isControlled) {
      setUncontrolledOpen(value);
    }
    onOpenChange?.(value);
  }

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

// forwardRef 确保 Presence 能拿到 Overlay 的 DOM ref，正确检测退出动画、延迟卸载。
const DialogOverlay = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Overlay>,
  React.ComponentProps<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => {
  return (
    <DialogPrimitive.Overlay
      ref={ref}
      data-slot="dialog-overlay"
      className={cn(
        "fixed inset-0 z-(--z-modal) bg-fill-scrim data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0",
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
  overlay?: boolean;
  zIndex?: number;
  portalContainer?: HTMLElement | null;
  /**
   * 桌面端垂直锚点。`center`（默认）上下居中；`top` 顶边钉在视口 12vh 处、只向下伸缩，
   * 内容高度随交互变化的弹窗用它，避免顶部控件跳动。移动端不受影响。
   */
  anchor?: "center" | "top";
  /** 桌面端宽度档位，见 `DIALOG_SIZE_CLASS`。 */
  size?: DialogSize;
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
  const defaultPortalContainer = usePortalContainer();
  const scope = portalScopeId(portalContainer ?? defaultPortalContainer);
  const stackKey = `${scope}|${instanceId}`;
  const stack = useModalStack().filter((id) => id.startsWith(`${scope}|`));
  const [contentNode, setContentNode] = React.useState<HTMLDivElement | null>(null);

  function setContentRef(node: HTMLDivElement | null) {
    setContentNode(node);
    if (typeof ref === "function") {
      ref(node);
    } else if (ref) {
      ref.current = node;
    }
  }

  // 外层封装在弹窗关闭时也可能挂载。跟随 Radix 内容节点入栈，等退场卸载后再出栈。
  React.useLayoutEffect(() => {
    if (contentNode) return modalStackStore.register(stackKey);
  }, [contentNode, stackKey]);

  const isTopmost = stack[stack.length - 1] === stackKey;
  // 栈顶弹窗坐 `--z-modal`，被压住的下一层退 10；遮罩再退 1。值是 CSS 变量，故用 calc。
  let computedZIndex: number | string = "calc(var(--z-modal) - 10)";
  if (isTopmost) {
    computedZIndex = "var(--z-modal)";
  }
  let overlayZIndex: number | string = "calc(var(--z-modal) - 1)";
  if (typeof zIndex === "number") {
    computedZIndex = zIndex;
    overlayZIndex = Math.max(0, zIndex - 1);
  }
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
        className="absolute top-5.75 right-5.75 cursor-pointer rounded-control text-fg-muted opacity-70 transition-opacity hover:opacity-100 focus:outline-hidden disabled:pointer-events-none data-[state=open]:bg-fill-strong [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-5"
      >
        <XIcon />
        <span className="sr-only">Close</span>
      </DialogPrimitive.Close>
    );
  }

  const headerCloseOffsetClassName = shouldShowCloseButton
    ? "sm:[&_[data-slot=dialog-header]]:mr-7 max-sm:[&_[data-slot=dialog-header]]:mx-7"
    : "";

  return (
    <DialogPortal data-slot="dialog-portal" container={portalContainer ?? undefined}>
      {overlayEl}
      <DialogPrimitive.Content
        ref={setContentRef}
        data-slot="dialog-content"
        className={cn(
          // 基础样式
          "fixed grid w-full gap-3 border border-line-overlay bg-surface-modal p-5 text-fg shadow-lg duration-200 outline-none [&>[data-slot=scroll-area]]:-mx-5 [&>[data-slot=scroll-area]]:px-5",
          // 移动端：底部弹出
          "max-sm:inset-x-0 max-sm:bottom-0 max-sm:rounded-t-surface max-sm:data-[state=closed]:animate-out max-sm:data-[state=closed]:fade-out-0 max-sm:data-[state=closed]:slide-out-to-bottom max-sm:data-[state=open]:animate-in max-sm:data-[state=open]:fade-in-0 max-sm:data-[state=open]:slide-in-from-bottom",
          // 桌面端：居中弹出
          "sm:left-[50%] sm:translate-x-[-50%] sm:rounded-surface sm:data-[state=closed]:animate-out sm:data-[state=closed]:fade-out-0 sm:data-[state=closed]:zoom-out-95 sm:data-[state=open]:animate-in sm:data-[state=open]:fade-in-0 sm:data-[state=open]:zoom-in-95",
          DIALOG_SIZE_CLASS[size],
          anchor === "top" ? "sm:top-[12vh]" : "sm:top-[50%] sm:translate-y-[-50%]",
          headerCloseOffsetClassName,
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
  return (
    <div
      data-slot="dialog-header"
      className={cn("mb-1.5 flex flex-col gap-2 text-center sm:text-left", className)}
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
        "mt-1.5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end [&>button]:h-10 [&>button]:flex-1 [&>button]:rounded-surface [&>button]:px-3 [&>button]:text-body-lg [&>button]:leading-[22px]",
        className,
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close className={buttonVariants({ variant: "outline", size: "large" })}>
          Close
        </DialogPrimitive.Close>
      )}
    </div>
  );
}

function DialogTitle({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("text-title-lg leading-6.5 font-medium text-fg", className)}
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
      className={cn("text-body-lg text-fg-muted", className)}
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

export type { DialogContentProps, DialogSize };
