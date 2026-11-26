import type { TerminalDirectory, TerminalReference } from "@sigo/terminals/contract";
import { useState } from "react";

import { useInbox } from "./inbox-api.ts";
import { InboxBadge, InboxPanel } from "./inbox-sidebar.tsx";
import { useLayout } from "./layout-api.ts";
import { environmentHref } from "./relay-route.ts";
import { SpaceTile, SplitSidebar } from "./ui/index.ts";
import { SidebarCollapseButton, WorkbenchFooter } from "./workbench-chrome.tsx";
import { navigate, spaceHref } from "./workbench-route.ts";

// Main 画板侧栏：顶行收起按钮、上半 Inbox、下半 Spaces、底栏三个入口。
// 两段各自折叠和滚动，Spaces 最多占 45%（SplitSidebar）；收起状态由壳层保存。

export function WorkbenchSidebar({
  directory,
  current,
  selectedSpace,
  chrome,
  onCollapse,
}: {
  /** 本机 core 目录；桌面在 core 连不上时也保留侧栏，让底栏入口仍可用。 */
  directory: TerminalDirectory | undefined;
  /** 当前打开的终端（终端页）。 */
  current: TerminalReference | undefined;
  /** 工作台主区正在显示的 Space；终端页为 undefined。 */
  selectedSpace: { coreId: string; spaceId: string } | undefined;
  /** 底栏入口与角标；由壳层按平台给出。 */
  chrome: {
    accountHref: string;
    settingsHref: string;
    noticeCount: number;
    addPhone: boolean;
  };
  onCollapse: () => void;
}) {
  const inbox = useInbox();
  const [inboxOpen, setInboxOpen] = useState(true);
  return (
    <aside className="workbench-sidebar" aria-label="侧栏">
      {/* 顶行 44px：桌面的红绿灯由系统画在左侧，右侧是收起按钮；空白处可拖动窗口。 */}
      <div className="workbench-titlebar">
        <SidebarCollapseButton onCollapse={onCollapse} />
      </div>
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
            <InboxPanel state={inbox} current={current} onReveal={() => setInboxOpen(true)} />
          ),
        }}
        bottom={{
          slot: "sidebar-spaces",
          title: "Spaces",
          content: directory ? (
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
            ))
          ) : (
            <p className="m-0 px-2 text-body-sm text-text-3">这台电脑上没有可用的 core。</p>
          ),
        }}
      />
      <WorkbenchFooter {...chrome} />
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
