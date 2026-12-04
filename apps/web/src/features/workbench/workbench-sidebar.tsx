import type { TerminalDirectory, TerminalReference } from "@sigo/terminals/contract";
import { useSearch } from "@tanstack/react-router";
import { useState } from "react";

import { SplitSidebar } from "../../ui/index.ts";
import { useInboxes } from "../inbox/inbox-api.ts";
import { InboxBadge, InboxPanel } from "../inbox/inbox-sidebar.tsx";
import { CommandPalette } from "./command-palette.tsx";
import { ComputerFilter } from "./computer-filter.tsx";
import {
  mergeInboxes,
  useComputerFilter,
  useComputers,
  visibleComputers,
  type ComputerStatus,
} from "./computers.ts";
import { useLayoutLiveBatch, useLayoutPushAvailable } from "./layout-api.ts";
import { layoutReadable } from "./layout-status.ts";
import { useShortcut } from "./shortcuts.ts";
import { ComputerSpaces } from "./sidebar-spaces.tsx";
import { useTerminalSpaceNames } from "./terminal-spaces.ts";
import {
  SidebarCollapseButton,
  SidebarSearchButton,
  WorkbenchFooter,
} from "./workbench-chrome.tsx";
import { useComputerClient } from "./workbench-context.ts";
import { useWorkbenchOverlays } from "./workbench-overlays.tsx";

function LayoutLiveIndicator({
  environmentId,
  coreId,
  enabled,
}: {
  environmentId: string;
  coreId: string;
  enabled: boolean;
}) {
  const client = useComputerClient(environmentId);
  const live = useLayoutPushAvailable(client, coreId);
  return (
    <span
      hidden
      data-slot="layout-live"
      data-core={coreId}
      data-live={enabled && live ? "true" : "false"}
    />
  );
}

/** 挂在侧栏常驻层，不随 Spaces 段折叠卸载（SIGO-196）：同一台电脑多个本机 core 复用单条 `/api/layout/watch` 连接。 */
function ComputerLayoutLive({
  environmentId,
  cores,
  status,
}: {
  environmentId: string;
  cores: TerminalDirectory["cores"];
  status: ComputerStatus;
}) {
  const client = useComputerClient(environmentId);
  const watchableCoreIds = cores
    .filter((core) => layoutReadable(status, core.machine) && !core.machine)
    .map((core) => core.coreId);
  useLayoutLiveBatch(client, watchableCoreIds, watchableCoreIds.length > 0);
  return (
    <>
      {cores.map((core) => (
        <LayoutLiveIndicator
          key={core.coreId}
          environmentId={environmentId}
          coreId={core.coreId}
          enabled={layoutReadable(status, core.machine) && !core.machine}
        />
      ))}
    </>
  );
}

// MainCards 画板侧栏：顶行收起按钮、上半 Inbox、下半 Spaces、底栏三个入口。
// 两段各自折叠和滚动，Spaces 最多占 45%（SplitSidebar）；收起状态由壳层保存。
// Spaces 按电脑分组（ComputerSpaces），不按 core。登录账号后桌面汇总账号下所有电脑（SIGO-112），
// Spaces 段头的「全部电脑」下拉可以只看一台；Inbox、Spaces 和 ⌘K 都跟着筛选。

export function WorkbenchSidebar({
  directory,
  directoryError,
  current,
  sidebarCollapsed,
  selectedSpace,
  chrome,
  onCollapse,
}: {
  /** 主区那台电脑的目录；桌面在本机 core 连不上时也保留侧栏，让底栏入口仍可用。 */
  directory: TerminalDirectory | undefined;
  directoryError: boolean;
  /** 当前打开的终端（终端页）。 */
  current: TerminalReference | undefined;
  sidebarCollapsed: boolean;
  /** 工作台主区正在显示的 Space；终端页为 undefined。 */
  selectedSpace: { environmentId: string; coreId: string; spaceId: string } | undefined;
  /** 底栏入口与角标；由壳层按平台给出。 */
  chrome: {
    noticeCount: number;
    addPhone: boolean;
  };
  onCollapse: () => void;
}) {
  const { computers, signedIn } = useComputers(directory, directoryError);
  const { filter, setFilter } = useComputerFilter();
  const visible = visibleComputers(computers, signedIn ? filter : "all");
  const inboxes = useInboxes(visible.map(({ environmentId }) => environmentId));
  const inbox = mergeInboxes(visible, inboxes);
  // Inbox 行副标题用「终端 → Space」映射，布局与 Spaces 段共用同一份查询。
  const spaceNames = useTerminalSpaceNames(visible);
  const scope =
    visible.length === computers.length ? "All computers" : (visible[0]?.name ?? "All computers");
  const [inboxOpen, setInboxOpen] = useState(true);
  const { paletteOpen, paletteGeneration, openPalette, closePalette } = useWorkbenchOverlays();
  const settingsOpen = useSearch({ strict: false, select: (search) => !!search.settings });
  useShortcut("command-palette", () => {
    if (paletteOpen) closePalette();
    else return openPalette();
  });
  return (
    <aside className="workbench-sidebar" aria-label="Sidebar">
      {/* 顶行 44px：桌面的红绿灯由系统画在左侧，右侧是收起按钮；空白处可拖动窗口。 */}
      <div className="workbench-titlebar">
        <SidebarCollapseButton onCollapse={onCollapse} />
      </div>
      <SidebarSearchButton onOpen={() => openPalette()} />
      {visible.map(({ environmentId, directory: shown, status }) => (
        <ComputerLayoutLive
          key={environmentId}
          environmentId={environmentId}
          cores={shown?.cores ?? []}
          status={status}
        />
      ))}
      <SplitSidebar
        aria-label="Inbox and Spaces"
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
              sidebarCollapsed={sidebarCollapsed}
              spaceNames={spaceNames}
              onReveal={() => setInboxOpen(true)}
            />
          ),
        }}
        bottom={{
          slot: "sidebar-spaces",
          title: "Spaces",
          // 未登录时只有本机，不显示筛选。
          action: signedIn && (
            <ComputerFilter computers={computers} filter={filter} onChange={setFilter} />
          ),
          content: visible.some(({ directory: shown, local }) => shown || !local) ? (
            visible.map((computer) => (
              <ComputerSpaces
                key={computer.environmentId}
                computer={computer}
                selected={
                  computer.environmentId === selectedSpace?.environmentId
                    ? selectedSpace
                    : undefined
                }
              />
            ))
          ) : (
            <p className="m-0 px-2 text-body-sm text-fg-subtle">
              No available core on this computer.
            </p>
          ),
        }}
      />
      <WorkbenchFooter {...chrome} />
      <CommandPalette
        open={paletteOpen && !settingsOpen}
        generation={paletteGeneration}
        onOpenChange={closePalette}
        computers={visible}
        scope={scope}
        filtered={visible.length !== computers.length}
        entries={inbox.inbox?.entries ?? []}
        spaceNames={spaceNames}
        selectedSpace={
          selectedSpace && directory
            ? { environmentId: directory.environmentId, coreId: selectedSpace.coreId }
            : undefined
        }
      />
    </aside>
  );
}
