import type { TerminalDirectory, TerminalReference } from "@sigo/terminals/contract";
import { useState } from "react";

import { Chevron, InboxPanel } from "./inbox-sidebar.tsx";
import { useLayout } from "./layout-api.ts";
import { environmentHref } from "./relay-route.ts";
import { navigate, spaceHref } from "./workbench-route.ts";

// Main 画板侧栏：上半 Inbox、下半 Spaces，两段各自折叠和滚动，Spaces 最多占 45%。

export function WorkbenchSidebar({
  directory,
  current,
  selectedSpace,
}: {
  directory: TerminalDirectory;
  /** 当前打开的终端（终端页）。 */
  current: TerminalReference | undefined;
  /** 工作台主区正在显示的 Space；终端页为 undefined。 */
  selectedSpace: { coreId: string; spaceId: string } | undefined;
}) {
  const [spacesOpen, setSpacesOpen] = useState(true);
  return (
    <aside className="workbench-sidebar" aria-label="侧栏">
      <nav aria-label="Inbox 与 Spaces" className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div data-slot="sidebar-inbox" className="min-h-0 flex-1 overflow-auto px-2 py-3">
          <InboxPanel current={current} directoryVisible={!current} />
        </div>
        <div
          data-slot="sidebar-spaces"
          className="flex max-h-[45%] flex-none flex-col gap-2.5 overflow-auto border-t border-hair px-2 pt-2 pb-2.5"
        >
          <div className="flex h-[26px] flex-none items-center gap-1.5 pr-1 pl-2">
            <button
              type="button"
              aria-expanded={spacesOpen}
              onClick={() => setSpacesOpen(!spacesOpen)}
              className="flex h-[26px] flex-1 items-center gap-1.5 border-0 bg-transparent p-0 text-left text-[12px] font-semibold text-muted-foreground"
            >
              <Chevron open={spacesOpen} />
              Spaces
            </button>
          </div>
          {spacesOpen &&
            directory.cores.map(({ coreId }, index) => (
              <CoreSpaces
                key={coreId}
                environmentId={directory.environmentId}
                coreId={coreId}
                showCore={directory.cores.length > 1}
                selected={selectedSpace?.coreId === coreId ? selectedSpace.spaceId : undefined}
                // 目录页没选过 Space 时，主区显示第一个 core 的第一个 Space。
                selectsFirst={!current && !selectedSpace && index === 0}
              />
            ))}
        </div>
      </nav>
    </aside>
  );
}

function CoreSpaces({
  environmentId,
  coreId,
  showCore,
  selected,
  selectsFirst,
}: {
  environmentId: string;
  coreId: string;
  showCore: boolean;
  selected: string | undefined;
  selectsFirst: boolean;
}) {
  const { layout } = useLayout(environmentId, coreId);
  const spaces = layout.data?.value?.spaces ?? [];
  const shown =
    spaces.find(({ id }) => id === selected)?.id ?? (selectsFirst ? spaces[0]?.id : undefined);
  return (
    <section aria-label={showCore ? `Core ${coreId}` : "Spaces"} className="flex flex-col gap-px">
      {showCore && (
        <div className="flex h-[22px] items-center px-2 text-[11px] font-medium text-text-3">
          <code className="truncate">{coreId}</code>
        </div>
      )}
      {layout.data && spaces.length === 0 && (
        <p className="m-0 px-2 text-[12px] text-text-3">还没有 Space</p>
      )}
      {spaces.map(({ id, name }, index) => {
        const label = name || `Space ${index + 1}`;
        return (
          <button
            key={id}
            type="button"
            aria-pressed={id === shown}
            onClick={() => navigate(environmentHref(spaceHref(coreId, id)))}
            className="flex h-7 items-center gap-2 rounded-control border-0 bg-transparent px-2 text-left text-[13px] text-foreground hover:bg-fill aria-pressed:bg-fill-2"
          >
            <span
              aria-hidden="true"
              className="grid size-[18px] flex-none place-items-center rounded-xs bg-fill-2 text-[11px] leading-none font-semibold text-muted-foreground"
            >
              {label.slice(0, 1).toUpperCase()}
            </span>
            <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
          </button>
        );
      })}
    </section>
  );
}
