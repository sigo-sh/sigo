/** 举报 / 申诉详情页共用的版块（照 `web-ops-report` / `web-ops-appeal` 稿，SIGLA-2344）。 */
import type { ReactNode } from "react";

import { cn } from "@sigla/uikit";

import { initialsOf } from "../../platform/opsAvatar";
import { OpsIcon } from "../../shell/OpsIcon";

/** 页顶告知：打开即写访问日志（ADR-0283 §7）。 */
export function InfoNote({ children }: { readonly children: ReactNode }) {
  return (
    <div
      role="note"
      className="text-label rounded-container mx-page-x bg-info/8 mb-3 flex shrink-0 items-center gap-2 px-3 py-2 shadow-[inset_0_0_0_1px_color-mix(in_oklch,var(--color-info)_24%,transparent)]"
    >
      <OpsIcon name="eye" size={14} strokeWidth={2} className="text-info shrink-0" />
      <span>{children}</span>
    </div>
  );
}

export function Section({
  title,
  note,
  children,
}: {
  readonly title: string;
  readonly note: string;
  readonly children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2.5">
      <div className="flex items-baseline gap-2">
        <h2 className="text-title m-0 font-semibold">{title}</h2>
        <span className="text-label text-muted-foreground">{note}</span>
      </div>
      {children}
    </section>
  );
}

export function Fact({
  label,
  strong,
  tone,
  children,
}: {
  readonly label: string;
  readonly strong?: boolean;
  readonly tone?: "warning" | "destructive" | undefined;
  readonly children: ReactNode;
}) {
  return (
    <>
      <dt className="text-label text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          "text-label m-0",
          strong && "font-semibold",
          tone === "warning" && "text-warning font-medium",
          tone === "destructive" && "text-destructive font-medium",
        )}
      >
        {children}
      </dd>
    </>
  );
}

export function Avatar({
  label,
  size = "md",
  square = false,
}: {
  readonly label: string;
  readonly size?: "sm" | "md" | "lg";
  readonly square?: boolean;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "bg-chart-3 text-on-fill flex shrink-0 items-center justify-center font-semibold",
        size === "lg"
          ? "text-body size-10"
          : size === "sm"
            ? "text-caption size-7"
            : "text-caption size-8",
        square ? "rounded-container" : "rounded-full",
      )}
    >
      {initialsOf(label)}
    </span>
  );
}
