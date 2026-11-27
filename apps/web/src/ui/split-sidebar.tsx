import * as React from "react";

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./collapsible.tsx";
import { cn } from "./lib/utils.ts";

interface SplitSidebarSection {
  /** 段标题（折叠按钮的文字）。 */
  title: React.ReactNode;
  /** 标题后的附加物：计数角标等。放在折叠按钮里，随按钮一起读出。 */
  adornment?: React.ReactNode;
  /** 段头右侧的独立控件（如「全部电脑」筛选）；在折叠按钮之外，单独可聚焦。 */
  action?: React.ReactNode;
  content: React.ReactNode;
  /** 受控展开；不给时按 `defaultOpen`（默认展开）自管。 */
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** 收起后仍保留内容（只隐藏）：内容里有快捷键监听等需要一直在的东西时用。 */
  keepMounted?: boolean;
  /** 段容器的 `data-slot`，供壳层和验收定位。 */
  slot?: string;
}

interface SplitSidebarProps extends Omit<React.ComponentProps<"nav">, "children"> {
  /** 上段：占满剩余高度。 */
  top: SplitSidebarSection;
  /** 下段：停在底部，最多占 45% 高度。 */
  bottom: SplitSidebarSection;
}

function SectionChevron() {
  return (
    <svg
      width="10"
      height="10"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="flex-none transition-transform group-data-[state=closed]/split-trigger:-rotate-90"
    >
      <path d="M4 6l4 4 4-4" />
    </svg>
  );
}

function Section({ section, className }: { section: SplitSidebarSection; className: string }) {
  const {
    title,
    adornment,
    action,
    content,
    open,
    defaultOpen = true,
    onOpenChange,
    keepMounted,
  } = section;
  return (
    <Collapsible
      data-slot={section.slot ?? "split-sidebar-section"}
      {...(open === undefined ? { defaultOpen } : { open })}
      {...(onOpenChange && { onOpenChange })}
      className={cn("flex min-h-0 flex-col gap-2.5 overflow-hidden px-2", className)}
    >
      <div className="flex h-6.5 flex-none items-center pr-1 pl-2">
        <CollapsibleTrigger className="group/split-trigger flex h-6.5 flex-1 cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-left text-label font-semibold text-fg-muted outline-none focus-visible:ring-2 focus-visible:ring-line-focus">
          <SectionChevron />
          {title}
          {adornment}
        </CollapsibleTrigger>
        {action}
      </div>
      {/* 段头固定，只有内容区滚动（MainCards 画板）。 */}
      <CollapsibleContent
        data-slot="split-sidebar-scroll"
        {...(keepMounted && { forceMount: true as const })}
        className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-auto data-[state=closed]:hidden"
      >
        {content}
      </CollapsibleContent>
    </Collapsible>
  );
}

/**
 * 两段侧栏（MainCards 画板）：上段占满剩余高度，下段停底、最多 45%；两段各自折叠、各自滚动，段头不随内容滚走。
 * web 专用，iPad 侧栏不用本件。
 */
function SplitSidebar({ top, bottom, className, ...props }: SplitSidebarProps) {
  return (
    <nav
      data-slot="split-sidebar"
      className={cn("flex min-h-0 flex-1 flex-col overflow-hidden", className)}
      {...props}
    >
      <Section section={top} className="flex-1 py-3" />
      <Section
        section={bottom}
        className="max-h-[45%] flex-none border-t border-line-hair pt-2 pb-2.5"
      />
    </nav>
  );
}

export { SplitSidebar };
export type { SplitSidebarProps, SplitSidebarSection };
