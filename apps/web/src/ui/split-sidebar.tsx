import * as React from "react";

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./collapsible.tsx";
import { cn } from "./lib/utils.ts";

interface SplitSidebarSection {
  /** Section title (text inside the collapsible trigger). */
  title: React.ReactNode;
  /** Adornment after the title, such as a count badge; rendered inside the trigger so it is announced together. */
  adornment?: React.ReactNode;
  /** Independent control on the right side of the section header (e.g., "All computers" filter); outside the trigger and focusable on its own. */
  action?: React.ReactNode;
  content: React.ReactNode;
  /** Controlled open state; falls back to uncontrolled state via `defaultOpen` (defaults to open). */
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Keep content mounted when collapsed (visually hidden); use when content holds always-active listeners such as keyboard shortcuts. */
  keepMounted?: boolean;
  /** Section container `data-slot`, used for shell and acceptance targeting. */
  slot?: string;
}

interface SplitSidebarProps extends Omit<React.ComponentProps<"nav">, "children"> {
  /** Top section: fills the remaining height. */
  top: SplitSidebarSection;
  /** Bottom section: anchored at the bottom, up to 45% height. */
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
      {/* Fixed section header; only the content area scrolls (MainCards board). */}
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
 * Two-section sidebar (MainCards board): the top section fills remaining height and the bottom
 * section stays anchored at the bottom (up to 45%); each collapses and scrolls independently while
 * keeping its header pinned. Web-only; the iPad sidebar does not use this component.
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
