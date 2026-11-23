"use client";

import * as React from "react";
import { createRoot } from "react-dom/client";
import { AlertDialog as AlertDialogPrimitive } from "radix-ui";

import { useDraggable } from "@sigla/uikit/hooks/use-draggable";
import { useIsMobile } from "@sigla/uikit/hooks/use-mobile";
import { cn } from "@sigla/uikit/lib/utils";
import { Button } from "@sigla/uikit/ui/button";
import { usePortalContainer } from "@sigla/uikit/ui/portal-container";

function AlertDialog({ ...props }: React.ComponentProps<typeof AlertDialogPrimitive.Root>) {
  return <AlertDialogPrimitive.Root data-slot="alert-dialog" {...props} />;
}

function AlertDialogTrigger({
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Trigger>) {
  return <AlertDialogPrimitive.Trigger data-slot="alert-dialog-trigger" {...props} />;
}

function AlertDialogPortal({
  container,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Portal>) {
  const defaultContainer = usePortalContainer();
  return (
    <AlertDialogPrimitive.Portal
      data-slot="alert-dialog-portal"
      container={container ?? defaultContainer}
      {...props}
    />
  );
}

function AlertDialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Overlay>) {
  return (
    <AlertDialogPrimitive.Overlay
      data-slot="alert-dialog-overlay"
      className={cn(
        "data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 fixed inset-0 z-(--z-modal) bg-black/50",
        className,
      )}
      {...props}
    />
  );
}

const AlertDialogContent = React.forwardRef<
  React.ComponentRef<typeof AlertDialogPrimitive.Content>,
  React.ComponentProps<typeof AlertDialogPrimitive.Content> & {
    size?: "default" | "sm";
    draggable?: boolean;
    zIndex?: number;
    portalContainer?: HTMLElement | null;
  }
>(function AlertDialogContent(
  { className, size = "default", draggable = true, zIndex, portalContainer, style, ...props },
  ref,
) {
  const isMobile = useIsMobile();
  const isDraggable = draggable && !isMobile;
  const { contentRef } = useDraggable(isDraggable);

  const setContentRef = React.useCallback(
    (node: HTMLDivElement | null) => {
      contentRef(node);
      if (typeof ref === "function") {
        ref(node);
        return;
      }
      if (ref) {
        ref.current = node;
      }
    },
    [contentRef, ref],
  );

  // 层级读 `--z-modal` 刻度（ADR-0128 决策 5），不再写死 50：内联 style 天然赢过 className，
  // 若这里留字面量，弹窗就永远读不到刻度，`z-(--z-modal)` 那个类等于死码。
  // 遮罩比弹窗低 1 —— 用 calc 而非减法，因为值现在是 CSS 变量不是数字。
  let computedZIndex: number | string = "var(--z-modal)";
  let overlayZIndex: number | string = "calc(var(--z-modal) - 1)";
  if (typeof zIndex === "number") {
    computedZIndex = zIndex;
    overlayZIndex = Math.max(0, zIndex - 1);
  }

  const overlayStyle: React.CSSProperties = {
    zIndex: overlayZIndex,
  };
  const wrapperStyle: React.CSSProperties = {
    zIndex: computedZIndex,
  };
  let contentStyle: React.CSSProperties = { zIndex: computedZIndex };
  if (style) {
    contentStyle = { ...style, zIndex: computedZIndex };
  }

  if (isDraggable) {
    return (
      <AlertDialogPortal container={portalContainer ?? undefined}>
        <AlertDialogOverlay style={overlayStyle} />
        <div className="fixed inset-0 flex items-center justify-center" style={wrapperStyle}>
          <AlertDialogPrimitive.Content
            ref={setContentRef}
            data-slot="alert-dialog-content"
            data-size={size}
            className={cn(
              "group/alert-dialog-content border-overlay-ring bg-modal data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 text-foreground rounded-surface grid w-full max-w-[calc(100%-2rem)] gap-3 border p-5 shadow-lg duration-200 outline-none data-[size=sm]:max-w-xs data-[size=default]:sm:max-w-120",
              className,
            )}
            style={contentStyle}
            {...props}
          />
        </div>
      </AlertDialogPortal>
    );
  }

  return (
    <AlertDialogPortal container={portalContainer ?? undefined}>
      <AlertDialogOverlay style={overlayStyle} />
      <AlertDialogPrimitive.Content
        ref={setContentRef}
        data-slot="alert-dialog-content"
        data-size={size}
        className={cn(
          "group/alert-dialog-content border-overlay-ring bg-modal data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 text-foreground rounded-surface fixed top-[50%] left-[50%] z-(--z-modal) grid w-full max-w-[calc(100%-2rem)] translate-x-[-50%] translate-y-[-50%] gap-3 border p-5 shadow-lg duration-200 data-[size=sm]:max-w-xs data-[size=default]:sm:max-w-120",
          className,
        )}
        style={contentStyle}
        {...props}
      />
    </AlertDialogPortal>
  );
});

function AlertDialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-dialog-header"
      className={cn(
        "grid grid-rows-[auto_1fr] place-items-center gap-4.5 text-center has-data-[slot=alert-dialog-media]:grid-rows-[auto_auto_1fr] has-data-[slot=alert-dialog-media]:gap-x-6 sm:group-data-[size=default]/alert-dialog-content:place-items-start sm:group-data-[size=default]/alert-dialog-content:text-left sm:group-data-[size=default]/alert-dialog-content:has-data-[slot=alert-dialog-media]:grid-rows-[auto_1fr]",
        className,
      )}
      {...props}
    />
  );
}

function AlertDialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-dialog-footer"
      className={cn(
        "[&>button]:rounded-control [&>button]:text-body-lg mt-1.5 flex flex-col-reverse gap-2 group-data-[size=sm]/alert-dialog-content:grid group-data-[size=sm]/alert-dialog-content:grid-cols-2 sm:flex-row sm:justify-end [&>button]:h-10 [&>button]:flex-1 [&>button]:px-3 [&>button]:leading-[22px]",
        className,
      )}
      {...props}
    />
  );
}

function AlertDialogTitle({
  className,
  draggable = true,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Title> & {
  draggable?: boolean;
}) {
  let dragTrigger: string | undefined;
  let draggableClassName = "";
  if (draggable) {
    dragTrigger = "";
    draggableClassName = "cursor-move select-none";
  }

  return (
    <AlertDialogPrimitive.Title
      data-slot="alert-dialog-title"
      data-drag-trigger={dragTrigger}
      className={cn(
        "text-foreground text-title-lg leading-6.5 font-medium sm:group-data-[size=default]/alert-dialog-content:group-has-data-[slot=alert-dialog-media]/alert-dialog-content:col-start-2",
        draggableClassName,
        className,
      )}
      {...props}
    />
  );
}

function AlertDialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Description>) {
  return (
    <AlertDialogPrimitive.Description
      data-slot="alert-dialog-description"
      className={cn("text-muted-foreground text-body-lg", className)}
      {...props}
    />
  );
}

function AlertDialogMedia({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-dialog-media"
      className={cn(
        "bg-fill-2 rounded-control mb-2 inline-flex size-16 items-center justify-center sm:group-data-[size=default]/alert-dialog-content:row-span-2 *:[svg:not([class*='size-'])]:size-8",
        className,
      )}
      {...props}
    />
  );
}

function AlertDialogAction({
  className,
  variant = "primary",
  size = "regular",
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Action> &
  Partial<Pick<React.ComponentProps<typeof Button>, "variant" | "size">>) {
  return (
    <Button variant={variant} size={size} asChild>
      <AlertDialogPrimitive.Action
        data-slot="alert-dialog-action"
        className={cn(className)}
        {...props}
      />
    </Button>
  );
}

function AlertDialogCancel({
  className,
  variant = "secondary",
  size = "regular",
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Cancel> &
  Partial<Pick<React.ComponentProps<typeof Button>, "variant" | "size">>) {
  return (
    <Button variant={variant} size={size} asChild>
      <AlertDialogPrimitive.Cancel
        data-slot="alert-dialog-cancel"
        className={cn(className)}
        {...props}
      />
    </Button>
  );
}

export interface ConfirmOptions {
  title?: React.ReactNode;
  content?: React.ReactNode;
  description?: React.ReactNode;
  cancelText?: React.ReactNode;
  confirmText?: React.ReactNode;
  cancel?: boolean;
  contentClassName?: string;
  footerClassName?: string;
  buttonClassName?: string;
  confirmClassName?: string;
  closeHandle?: boolean;
  onClose?: (result: boolean) => void;
  cancelProps?: Omit<React.ComponentProps<typeof Button>, "children" | "onClick">;
  confirmProps?: Omit<React.ComponentProps<typeof Button>, "children" | "onClick">;
  conformProps?: Omit<React.ComponentProps<typeof Button>, "children" | "onClick">;
}

function ConfirmDialog({
  options,
  onConfirm,
  onCancel,
}: {
  options: ConfirmOptions;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const [open, setOpen] = React.useState(true);
  const content = options.content ?? options.description;
  const showCancel = options.cancel !== false;
  const confirmButtonProps = options.confirmProps ?? options.conformProps;
  const cancelClassName = cn(options.buttonClassName, options.cancelProps?.className);
  const confirmClassName = cn(
    options.buttonClassName,
    options.confirmClassName,
    confirmButtonProps?.className,
  );

  const handleConfirm = () => {
    setOpen(false);
    onConfirm();
  };

  const handleCancel = () => {
    setOpen(false);
    onCancel();
  };

  return (
    <AlertDialog open={open} onOpenChange={(value) => !value && handleCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          {options.title && <AlertDialogTitle>{options.title}</AlertDialogTitle>}
          {content && (
            <AlertDialogDescription asChild>
              <div className={options.contentClassName}>{content}</div>
            </AlertDialogDescription>
          )}
        </AlertDialogHeader>
        <AlertDialogFooter className={options.footerClassName}>
          {showCancel && (
            <Button
              variant="secondary"
              {...options.cancelProps}
              className={cancelClassName}
              onClick={handleCancel}
            >
              {options.cancelText || "Cancel"}
            </Button>
          )}
          <Button {...confirmButtonProps} className={confirmClassName} onClick={handleConfirm}>
            {options.confirmText || "Confirm"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function confirm(options: ConfirmOptions = {}): Promise<boolean> {
  return new Promise((resolve) => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    let closed = false;

    const cleanup = (result: boolean) => {
      if (closed) {
        return;
      }
      closed = true;
      options.onClose?.(result);
      root.unmount();
      container.remove();
      resolve(result);
    };

    const handleConfirm = () => {
      cleanup(true);
    };

    const handleCancel = () => {
      cleanup(false);
    };

    root.render(
      <ConfirmDialog options={options} onConfirm={handleConfirm} onCancel={handleCancel} />,
    );
  });
}

export {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogOverlay,
  AlertDialogPortal,
  AlertDialogTitle,
  AlertDialogTrigger,
  confirm,
};
