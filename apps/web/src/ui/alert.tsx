import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { XIcon } from "lucide-react";

import { cn } from "./lib/utils.js";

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
        "destructive-banner":
          "bg-destructive/10 text-destructive block rounded-none border-0 border-b border-destructive/20 text-center *:data-[slot=alert-description]:justify-items-center *:data-[slot=alert-description]:text-destructive",
      },
      dismissible: {
        true: "pr-10",
        false: "",
      },
    },
    compoundVariants: [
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
 * 可关闭提示用户能永久关掉，按定义不是必须打断的强制态，因此退出 `role="alert"`。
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
