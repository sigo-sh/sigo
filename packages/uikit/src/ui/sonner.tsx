"use client";

import * as React from "react";
import { AlertTriangle, CheckCircle2, Info, Loader2, XOctagon } from "lucide-react";
import {
  Toaster as Sonner,
  toast as sonnerToast,
  type ExternalToast,
  type ToasterProps,
  type ToastT,
} from "sonner";

import { TOASTER_SELECTOR } from "@sigla/uikit/lib/toast-layer";

/**
 * sonner 布局补丁：
 * 1. toaster 显式恢复指针事件：modal 打开时 Radix 给 body 挂 `pointer-events: none`，
 *    toaster 在弹窗 portal 之外会继承它，关闭键 / action 全点不到（SIGLA-1072，另见 lib/toast-layer）
 * 2. icon 与标题顶部对齐（覆盖 sonner 默认的 align-items:center）
 * 3. 有 action/cancel 按钮时切换 grid 布局，让按钮在 content 下方独立成行
 */
const SONNER_LAYOUT_PATCH = `
${TOASTER_SELECTOR} { pointer-events: auto; }
[data-sonner-toast] { align-items: start !important; }
[data-sonner-toast]:has([data-button]) {
  display: grid !important;
  grid-template-columns: auto auto 1fr;
  gap: 12px 8px !important;
}
[data-sonner-toast]:has([data-button]):has([data-icon]) { grid-template-columns: auto auto auto 1fr; }
[data-sonner-toast]:has([data-button]) > [data-icon] { grid-area: 1/1; }
[data-sonner-toast]:has([data-button]) > [data-content] { grid-area: 1/1/auto/-1; }
[data-sonner-toast]:has([data-button]):has([data-icon]) > [data-content] { grid-column: 2/-1; }
[data-sonner-toast]:has([data-button]) > [data-cancel] { grid-row: 2; grid-column: 1; }
[data-sonner-toast]:has([data-button]) > [data-action] { grid-row: 2; grid-column: 2; }
[data-sonner-toast]:has([data-button]):has([data-icon]) > [data-cancel] { grid-column: 2; }
[data-sonner-toast]:has([data-button]):has([data-icon]) > [data-action] { grid-column: 3; }
[data-sonner-toast]:has([data-button]):not(:has([data-cancel])) > [data-action] { grid-column: 1; }
[data-sonner-toast]:has([data-button]):has([data-icon]):not(:has([data-cancel])) > [data-action] { grid-column: 2; }
`;

/**
 * 视口边距（SIGLA-1074，对齐官方实测）：右/左 18、底/顶 12。四边都给，position 切到 top-left 时
 * 同样贴 x=18 / y=12；mobileOffset 管 sonner 内置 ≤600px 全宽模式，口径一致。
 */
const TOASTER_OFFSET = { top: 12, right: 18, bottom: 12, left: 18 } as const;

const Toaster = ({ containerAriaLabel = "Notifications", ...props }: ToasterProps) => {
  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: SONNER_LAYOUT_PATCH }} />
      <Sonner
        ref={(node) => {
          // Sonner 2.0.7 会把 hotkey 无条件拼进 aria-label；升级到可独立配置名字的版本后移除。
          node?.setAttribute("aria-label", containerAriaLabel);
        }}
        theme="dark"
        className="toaster group"
        position="bottom-right"
        // 多条并存时纵向展开成整卡列，每条终态都可读，不靠 hover 才展开（SIGLA-1074）
        expand
        duration={7_000}
        offset={TOASTER_OFFSET}
        mobileOffset={TOASTER_OFFSET}
        closeButton
        containerAriaLabel={containerAriaLabel}
        icons={{
          success: <CheckCircle2 className="size-5" />,
          info: <Info className="size-5" />,
          warning: <AlertTriangle className="size-5" />,
          error: <XOctagon className="size-5" />,
          loading: <Loader2 className="size-5 animate-spin" />,
        }}
        toastOptions={{
          classNames: {
            toast:
              "!bg-card !border !border-solid !border-border !rounded-container !p-4 !shadow-overlay !gap-2",
            content: "!pr-8 !gap-[2px]",
            title:
              "!text-body !font-medium !leading-[22px] !text-foreground flex gap-2 items-center ",
            description: "!text-body !font-normal !leading-[22px] !text-muted-foreground",
            closeButton:
              "!absolute !right-[11px] !top-[11px] !left-auto !bottom-auto !transform-none !size-[26px] !rounded-container !border-none !bg-transparent !text-muted-foreground hover:!text-foreground [&_svg]:!size-5 !opacity-100",
            icon: "!w-[22px] !h-[22px] !shrink-0 !flex !items-center !justify-center",
            actionButton:
              "!bg-foreground !text-background !rounded-container !px-1.5 !py-1 !text-label !font-medium !leading-[18px] !border-none !h-auto !min-h-0 !ml-0 !w-auto",
            cancelButton:
              "!bg-fill-2 !text-foreground !rounded-container !px-1.5 !py-1 !text-label !font-medium !leading-[18px] !border-none !h-auto !min-h-0 !ml-0 !w-auto",
            error:
              "[&_[data-title]]:!text-destructive [&_[data-description]]:!text-destructive [&_[data-icon]]:!text-destructive",
            warning:
              "[&_[data-title]]:!text-warning [&_[data-description]]:!text-warning [&_[data-icon]]:!text-warning",
          },
        }}
        style={
          {
            "--normal-bg": "var(--color-card)",
            "--normal-text": "var(--color-foreground)",
            "--normal-border": "var(--color-border)",
            "--success-bg": "var(--color-card)",
            "--success-text": "var(--color-foreground)",
            "--success-border": "var(--color-border)",
            "--error-bg": "var(--color-card)",
            "--error-text": "var(--color-destructive)",
            "--error-border": "var(--color-border)",
            "--warning-bg": "var(--color-card)",
            "--warning-text": "var(--color-warning)",
            "--warning-border": "var(--color-border)",
            "--info-bg": "var(--color-card)",
            "--info-text": "var(--color-foreground)",
            "--info-border": "var(--color-border)",
            "--border-radius": "12px",
            "--width": "308px",
          } as React.CSSProperties
        }
        {...props}
      />
    </>
  );
};

// ==================== 兼容层 ====================
// 兼容旧版 @/components/ui/use-toast 的 API

type ToastType = "success" | "error" | "warning" | "info";
type ToastVariant = "default" | "destructive" | "simple" | "orderSuccess" | "orderFailure";
type ToastId = ReturnType<typeof sonnerToast>;

/** toast.show() 对象参数 */
interface ToastShowObjectProps extends ToastCompatOptions {
  type?: ToastType;
  txt?: React.ReactNode;
}

/** toast.show() 参数 */
type ToastShowProps = string | ToastShowObjectProps;

/** toast.show() 选项 */
interface ToastShowOpts extends Pick<ExternalToast, "duration" | "position" | "toasterId"> {
  type?: ToastType;
}

/** useToast() 中 toast 函数的参数 */
interface ToastCompatOptions extends Omit<ExternalToast, "description"> {
  title?: React.ReactNode;
  description?: React.ReactNode;
  variant?: ToastVariant;
}

const EMPTY_TOASTS: ToastT[] = [];

interface ToastCallable {
  (props?: ToastCompatOptions): ToastId;
  show: (props: ToastShowProps, opts?: ToastShowOpts) => ToastId;
}

interface UseToastResult {
  toast: ToastCallable;
  dismiss: typeof sonnerToast.dismiss;
  toasts: ToastT[];
}

function hasNode(value: React.ReactNode): boolean {
  return value !== undefined && value !== null;
}

function resolveDescription(txt?: React.ReactNode, description?: React.ReactNode): React.ReactNode {
  if (hasNode(txt)) {
    return txt;
  }

  return description;
}

function resolveMainMessage(
  title?: React.ReactNode,
  description?: React.ReactNode,
): React.ReactNode {
  if (hasNode(title)) {
    return title;
  }

  return description;
}

function resolveSubDescription(
  title?: React.ReactNode,
  description?: React.ReactNode,
): React.ReactNode | undefined {
  if (!hasNode(title)) {
    return undefined;
  }

  if (!hasNode(description)) {
    return undefined;
  }

  return description;
}

function createToastOptions(
  props: Partial<Omit<ExternalToast, "description">>,
  description?: React.ReactNode,
): ExternalToast {
  const options: ExternalToast = { ...props };

  if (hasNode(description)) {
    options.description = description;
  }

  return options;
}

function getToastTypeFromVariant(variant?: ToastVariant): ToastType | undefined {
  switch (variant) {
    case "destructive":
    case "orderFailure":
      return "error";
    case "orderSuccess":
      return "success";
    default:
      return undefined;
  }
}

function resolveToastType(type?: ToastType, variant?: ToastVariant): ToastType | undefined {
  if (type) {
    return type;
  }

  return getToastTypeFromVariant(variant);
}

function showByType(
  type: ToastType | undefined,
  message: React.ReactNode,
  options?: ExternalToast,
): ToastId {
  switch (type) {
    case "success":
      return sonnerToast.success(message, options);
    case "error":
      return sonnerToast.error(message, options);
    case "warning":
      return sonnerToast.warning(message, options);
    case "info":
      return sonnerToast.info(message, options);
    default:
      return sonnerToast(message, options);
  }
}

function showCompatToast(props: ToastShowProps, opts: ToastShowOpts = {}): ToastId {
  // 字符串形式
  if (typeof props === "string") {
    const { type = "success", ...toastOptions } = opts;

    return showByType(type, props, createToastOptions(toastOptions));
  }

  // 对象形式
  const { type, title, txt, description, variant, ...restProps } = props;
  const desc = resolveDescription(txt, description);
  const mainMessage = resolveMainMessage(title, desc);
  const subDescription = resolveSubDescription(title, desc);
  const resolvedType = resolveToastType(type, variant);

  return showByType(resolvedType, mainMessage, createToastOptions(restProps, subDescription));
}

function showToast(props: ToastCompatOptions = {}): ToastId {
  const { title, description, variant, ...restProps } = props;
  const mainMessage = resolveMainMessage(title, description);
  const subDescription = resolveSubDescription(title, description);
  const resolvedType = resolveToastType(undefined, variant);

  if (variant === "simple") {
    return sonnerToast(mainMessage, createToastOptions(restProps));
  }

  return showByType(resolvedType, mainMessage, createToastOptions(restProps, subDescription));
}

/**
 * 兼容旧版 toast.show() API
 *
 * @example
 * // 字符串形式
 * toast.show("操作成功", { type: "success" });
 *
 * // 对象形式
 * toast.show({ type: "error", title: "标题", txt: "内容" });
 */
const toastCompat: ToastCallable = Object.assign(showToast, {
  show: showCompatToast,
});

/**
 * 兼容旧版 useToast() hook
 *
 * @example
 * const { toast, dismiss } = useToast();
 * toast({ title: "标题", description: "内容", variant: "destructive" });
 */
function useToast(): UseToastResult {
  return {
    toast: toastCompat,
    dismiss: sonnerToast.dismiss,
    // Sonner 自行管理渲染，toasts 返回空数组保持类型兼容
    toasts: EMPTY_TOASTS,
  };
}

export { Toaster, toastCompat, useToast };
export { toast } from "sonner";
