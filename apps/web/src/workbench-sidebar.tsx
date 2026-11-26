import type { TerminalDirectory, TerminalReference } from "@sigo/terminals/contract";
import { useState } from "react";

import { useInbox } from "./inbox-api.ts";
import { InboxBadge, InboxPanel } from "./inbox-sidebar.tsx";
import { ComputerSpaces } from "./sidebar-spaces.tsx";
import { useTerminalSpaceNames } from "./terminal-spaces.ts";
import { SplitSidebar } from "./ui/index.ts";
import { SidebarCollapseButton, WorkbenchFooter } from "./workbench-chrome.tsx";

// Main 画板侧栏：顶行收起按钮、上半 Inbox、下半 Spaces、底栏三个入口。
// 两段各自折叠和滚动，Spaces 最多占 45%（SplitSidebar）；收起状态由壳层保存。
// Spaces 按电脑分组（ComputerSpaces），不按 core。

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
  // Inbox 行副标题用「终端 → Space」映射，布局与 Spaces 段共用同一份查询。
  const spaceNames = useTerminalSpaceNames(directory);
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
            <InboxPanel
              state={inbox}
              current={current}
              spaceNames={spaceNames}
              onReveal={() => setInboxOpen(true)}
            />
          ),
        }}
        bottom={{
          slot: "sidebar-spaces",
          title: "Spaces",
          content: directory ? (
            <ComputerSpaces
              directory={directory}
              selected={selectedSpace}
              selectsFirst={!current && !selectedSpace}
            />
          ) : (
            <p className="m-0 px-2 text-body-sm text-text-3">这台电脑上没有可用的 core。</p>
          ),
        }}
      />
      <WorkbenchFooter {...chrome} />
    </aside>
  );
}
