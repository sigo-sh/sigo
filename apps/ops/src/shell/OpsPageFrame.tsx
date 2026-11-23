/**
 * 运营台主区（照稿，SIGLA-2344）：侧栏右边的圆角卡片 + 页头（右上角是当前运营人员）。各页把工具条 / 正文放在 children。
 */
import type { ReactNode } from "react";

import { PageHeader } from "@sigla/uikit";

import type { OpsMeWire } from "../platform/opsApi";
import { OpsIcon } from "./OpsIcon";
import { OpsIdentity } from "./OpsIdentity";
import { OpsLink } from "./OpsLink";

export function OpsPageFrame({
  operator,
  title,
  subtitle,
  back,
  actions,
  children,
}: {
  readonly operator: OpsMeWire;
  readonly title: ReactNode;
  readonly subtitle?: ReactNode;
  /** 详情页左上角返回（到列表）。 */
  readonly back?: { readonly href: string; readonly label: string };
  /** 页头右侧、身份块左边的动作（如 Groups 的 New official group）。 */
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <main className="bg-card rounded-surface ring-card-edge relative my-2 mr-2 flex min-w-0 flex-1 flex-col overflow-hidden ring-1">
      <PageHeader
        className="shrink-0 [&>div]:border-b-0"
        title={title}
        subtitle={subtitle}
        leading={
          back === undefined ? undefined : (
            <OpsLink
              href={back.href}
              aria-label={back.label}
              title={back.label}
              className="text-muted-foreground hover:bg-fill rounded-control flex size-7 items-center justify-center"
            >
              <OpsIcon name="back" strokeWidth={2} />
            </OpsLink>
          )
        }
        actions={
          actions === undefined ? (
            <OpsIdentity operator={operator} />
          ) : (
            <span className="flex items-center gap-4">
              {actions}
              <OpsIdentity operator={operator} />
            </span>
          )
        }
      />
      {children}
    </main>
  );
}
