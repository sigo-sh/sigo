import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { XIcon } from "lucide-react";

import { cn } from "@sigla/uikit/lib/utils";

const alertVariants = cva(
  "relative grid w-full grid-cols-[0_1fr] items-start gap-y-0.5 rounded-container border px-4 py-3 text-body-lg has-[>svg]:grid-cols-[calc(var(--spacing)*4)_1fr] has-[>svg]:gap-x-3 [&>svg]:size-4 [&>svg]:translate-y-0.5 [&>svg]:text-current",
  {
    variants: {
      variant: {
        default: "bg-card text-card-foreground",
        banner:
          "bg-primary text-primary-foreground block rounded-none border-0 text-center *:data-[slot=alert-description]:justify-items-center *:data-[slot=alert-description]:text-primary-foreground",
        destructive:
          "bg-card text-destructive *:data-[slot=alert-description]:text-destructive/90 [&>svg]:text-current",
        // 页面级强制态横幅（如下架市场）：与 banner 同版式，错误语义色。
        "destructive-banner":
          "bg-destructive/10 text-destructive block rounded-none border-0 border-b border-destructive/20 text-center *:data-[slot=alert-description]:justify-items-center *:data-[slot=alert-description]:text-destructive",
      },
      dismissible: {
        true: "pr-10",
        false: "",
      },
    },
    compoundVariants: [
      // 居中排版的 banner 要左右等宽留白，否则关闭按钮会把文案挤偏。
      { variant: "banner", dismissible: true, className: "pl-10" },
    ],
    defaultVariants: {
      variant: "default",
      dismissible: false,
    },
  },
);

/**
 * 「可关闭」态是全有或全无：给了 `onDismiss` 就必须给 `dismissLabel`。
 *
 * uikit 不接 catalog，关闭按钮的无障碍名只能由消费方给译文；做成配对必填后，漏给是**编译
 * 错误**，而不是悄悄给 17 个 locale 发一个英文读屏名——包里的裸字面量两道 i18n 闸都看不见
 * （`i18n:english-source` 只查 msgid 里的中文，`i18n:visible-source` 只管 Lingui 管辖的文案）。
 *
 * 传 `onDismiss` 同时让本条 alert 退出 `role="alert"`：可关闭 = 用户可以永久关掉的提示，
 * 按定义不是必须打断的强制态，强制态不开这个口。二者互斥由这里的类型 + 渲染结构共同保证——
 * 同一条 alert 不可能既 `role="alert"` 又可关闭（SIGLA-404）。
 */
type AlertDismissProps =
  | { readonly onDismiss: () => void; readonly dismissLabel: string }
  | { readonly onDismiss?: undefined; readonly dismissLabel?: undefined };

type AlertProps = React.ComponentProps<"div"> &
  Omit<VariantProps<typeof alertVariants>, "dismissible"> &
  AlertDismissProps;

function Alert({ className, variant, children, onDismiss, dismissLabel, ...props }: AlertProps) {
  const dismissible = onDismiss !== undefined;

  return (
    <div
      data-slot="alert"
      role={dismissible ? "status" : "alert"}
      className={cn(alertVariants({ variant, dismissible }), className)}
      {...props}
    >
      {children}
      {onDismiss && (
        <button
          type="button"
          data-slot="alert-dismiss"
          aria-label={dismissLabel}
          onClick={onDismiss}
          className="focus-visible:ring-ring/50 rounded-control absolute top-3 right-3 cursor-pointer text-current opacity-70 transition-opacity hover:opacity-100 focus-visible:ring-[3px] focus-visible:outline-none [&_svg]:pointer-events-none [&_svg]:size-4"
        >
          <XIcon />
        </button>
      )}
    </div>
  );
}

function AlertTitle({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-title"
      className={cn("col-start-2 line-clamp-1 min-h-4 font-medium tracking-tight", className)}
      {...props}
    />
  );
}

function AlertDescription({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-description"
      className={cn(
        "text-muted-foreground text-body-lg col-start-2 grid justify-items-start gap-1 [&_p]:leading-relaxed",
        className,
      )}
      {...props}
    />
  );
}

export { Alert, AlertTitle, AlertDescription };
