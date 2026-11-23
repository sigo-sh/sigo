/** 登录 / TOTP 注册共用的居中卡片（SIG-262）：不挂侧栏，只有身份与当步表单。 */
import type { ReactNode } from "react";

import { cn } from "@sigla/uikit";

import { OpsIcon } from "../../shell/OpsIcon";

export function AuthLayout({
  title,
  description,
  wide = false,
  children,
}: {
  readonly title: string;
  readonly description?: ReactNode;
  readonly wide?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <main className="bg-background text-foreground flex min-h-screen items-center justify-center p-6">
      <div
        className={cn(
          "bg-card ring-card-edge rounded-surface flex w-full flex-col gap-5 p-6 ring-1",
          wide ? "max-w-[520px]" : "max-w-[400px]",
        )}
      >
        <div className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className="bg-fill-2 text-info rounded-control flex size-7 items-center justify-center"
          >
            <OpsIcon name="shieldCheck" size={16} strokeWidth={2} />
          </span>
          <span className="text-body font-semibold">Sigla Ops</span>
        </div>
        <div className="flex flex-col gap-1">
          <h1 className="text-title-lg m-0 font-semibold">{title}</h1>
          {description !== undefined && (
            <p className="text-body-lg text-muted-foreground m-0">{description}</p>
          )}
        </div>
        {children}
      </div>
    </main>
  );
}
