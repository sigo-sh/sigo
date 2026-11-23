import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";

import { cn } from "@sigla/uikit";
import { Tooltip } from "@sigla/uikit/ui/tooltip";

import type { NavItem } from "./navModel";

/**
 * 收起态 tooltip（ADR-0200 §2）：图标右侧，`--tooltip` 底色。
 * 首次悬停延迟 / 300ms 内移到下一个立即切换由外层 `TooltipProvider` 的 delayDuration / skipDelayDuration 给；
 * Radix 键盘聚焦本就立即出。
 */
export function RailTip({
  label,
  meta,
  children,
}: {
  readonly label: ReactNode;
  readonly meta?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <Tooltip
      side="right"
      arrow={false}
      delayDuration={400}
      content={
        <span className="text-label flex items-center gap-2 leading-4 font-medium whitespace-nowrap">
          {label}
          {meta ? <span className="font-normal opacity-60">{meta}</span> : null}
        </span>
      }
    >
      {children}
    </Tooltip>
  );
}

export function SidebarNavLink({
  item,
  rail,
  onNavigate,
}: {
  readonly item: NavItem;
  readonly rail: boolean;
  readonly onNavigate?: (() => void) | undefined;
}) {
  const Icon = item.icon;
  const link = (
    <Link
      {...item.link}
      data-testid={`nav-${item.key}`}
      // Trade 的 href 指向某一个市场，TanStack 自动激活认不出其余 `/trade/*`，按前缀显式给。
      aria-current={item.active ? "page" : undefined}
      aria-label={rail ? item.label : undefined}
      onClick={onNavigate}
      className={cn(
        "rounded-control text-body-lg flex items-center transition-colors duration-200 outline-none",
        "hover:bg-fill hover:text-foreground focus-visible:ring-ring/50 focus-visible:ring-2",
        rail ? "h-9 w-10 justify-center" : "h-[34px] gap-2.5 px-2.5",
        item.active ? "bg-fill text-foreground font-medium" : "text-muted-foreground font-normal",
      )}
    >
      <Icon className={rail ? "size-[18px]" : "size-[17px] shrink-0"} aria-hidden="true" />
      {rail ? null : <span className="flex-1 truncate">{item.label}</span>}
    </Link>
  );
  return rail ? <RailTip label={item.label}>{link}</RailTip> : link;
}
