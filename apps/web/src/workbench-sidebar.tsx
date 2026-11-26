import type { TerminalDirectory, TerminalReference } from "@sigo/terminals/contract";
import { useState } from "react";

import { useInbox } from "./inbox-api.ts";
import { InboxBadge, InboxPanel } from "./inbox-sidebar.tsx";
import { useLayout } from "./layout-api.ts";
import { environmentHref } from "./relay-route.ts";
import { SpaceTile, SplitSidebar } from "./ui/index.ts";
import { navigate, spaceHref } from "./workbench-route.ts";

// Main 画板侧栏：上半 Inbox、下半 Spaces，两段各自折叠和滚动，Spaces 最多占 45%（SplitSidebar）。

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
  const inbox = useInbox();
  const [inboxOpen, setInboxOpen] = useState(true);
  return (
    <aside className="workbench-sidebar" aria-label="侧栏">
      {/* 顶行 44px：桌面的红绿灯落在这里，空白处可拖动窗口；内容（收起按钮等）归 F1。 */}
      <div className="workbench-titlebar" />
      <SplitSidebar
        aria-label="Inbox 与 Spaces"
        top={{
          slot: "sidebar-inbox",
          title: "Inbox",
          adornment: <InboxBadge state={inbox} />,
          open: inboxOpen,
          onOpenChange: setInboxOpen,
          // ⌘J 的处理器挂在 Inbox 里，收起时也要在。
          keepMounted: true,
          content: (
            <InboxPanel
              state={inbox}
              current={current}
              directoryVisible={!current}
              onReveal={() => setInboxOpen(true)}
            />
          ),
        }}
        bottom={{
          slot: "sidebar-spaces",
          title: "Spaces",
          content: directory.cores.map(({ coreId }, index) => (
            <CoreSpaces
              key={coreId}
              environmentId={directory.environmentId}
              coreId={coreId}
              showCore={directory.cores.length > 1}
              selected={selectedSpace?.coreId === coreId ? selectedSpace.spaceId : undefined}
              // 目录页没选过 Space 时，主区显示第一个 core 的第一个 Space。
              selectsFirst={!current && !selectedSpace && index === 0}
            />
          )),
        }}
      />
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
        <div className="flex h-5.5 items-center px-2 text-caption font-medium text-text-3">
          <code className="truncate">{coreId}</code>
        </div>
      )}
      {layout.data && spaces.length === 0 && (
        <p className="m-0 px-2 text-body-sm text-text-3">还没有 Space</p>
      )}
      {spaces.map(({ id, name }, index) => {
        const label = name || `Space ${index + 1}`;
        return (
          <button
            key={id}
            type="button"
            aria-pressed={id === shown}
            onClick={() => navigate(environmentHref(spaceHref(coreId, id)))}
            data-slot="space-row"
            className="flex h-row-dense items-center gap-2 rounded-control border-0 bg-transparent px-2 text-left text-body text-foreground hover:bg-hover aria-pressed:bg-selected"
          >
            <SpaceTile name={label} />
            <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
          </button>
        );
      })}
    </section>
  );
}
