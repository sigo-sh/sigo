"use client";

import { AlertTriangle, CheckCircle2, Info, Loader2, XOctagon } from "lucide-react";
import * as React from "react";
import { Toaster as Sonner, type ToasterProps } from "sonner";

import { TOASTER_SELECTOR } from "./lib/toast-layer.ts";

/**
 * sonner 布局补丁：
 * 1. toaster 显式恢复指针事件：modal 打开时 Radix 给 body 挂 `pointer-events: none`；
 * 2. icon 与标题顶部对齐；
 * 3. 有 action / cancel 按钮时切换 grid 布局，让按钮独占一行。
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

/** 视口边距：右/左 18、底/顶 12；mobileOffset 管 sonner 内置 ≤600px 全宽模式。 */
const TOASTER_OFFSET = { top: 12, right: 18, bottom: 12, left: 18 } as const;

const Toaster = ({ containerAriaLabel = "Notifications", ...props }: ToasterProps) => {
  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: SONNER_LAYOUT_PATCH }} />
      <Sonner
        theme="dark"
        className="toaster group"
        position="bottom-right"
        // 多条并存时纵向展开成整卡列，每条终态都可读。
        expand
        duration={7_000}
        offset={TOASTER_OFFSET}
        mobileOffset={TOASTER_OFFSET}
        closeButton
        hotkey={[]}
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
              "[&_[data-title]]:!text-status-attention [&_[data-description]]:!text-status-attention [&_[data-icon]]:!text-status-attention",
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
            "--border-radius": "var(--radius-container)",
            "--width": "308px",
          } as React.CSSProperties
        }
        {...props}
      />
    </>
  );
};

export { Toaster };
export { toast } from "sonner";
