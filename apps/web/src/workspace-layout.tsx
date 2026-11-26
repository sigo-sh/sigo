import { layoutIds, type LayoutIntent, type LayoutNode } from "@sigo/layout/contract";
import type { InboxEntry, TerminalDirectory } from "@sigo/terminals/contract";
import { SquareSplitHorizontal, SquareSplitVertical } from "lucide-react";
import { useState, type ReactNode } from "react";

import { useInbox } from "./inbox-api.ts";
import { useLayout } from "./layout-api.ts";
import { PaneAttentionBar, PaneHeading } from "./pane-chrome.tsx";
import { PaneContextMenu, PaneMenuButton, usePaneFontSize } from "./pane-menu.tsx";
import { paneAttention, paneEntry } from "./pane-status.ts";
import { shortcutHint, useShortcut } from "./shortcuts.ts";
import { paneTerminals, tabStatus } from "./tab-status.ts";
import { TerminalObserver, type TerminalChrome } from "./terminal-observer.tsx";
import { Alert, AlertDescription, Button, PaneFrame } from "./ui/index.ts";
import { WorkspaceTabBar } from "./workspace-tabs.tsx";

// 工作台的标签栏和窗格区（Main 画板主区，路线文档线 G）。当前 core 由侧栏选中的 Space 决定；
// 选中的标签、焦点窗格和展开的窗格是本机视图状态，放在这一层，标签栏、窗格和快捷键共用，不写进布局。

type Core = TerminalDirectory["cores"][number];

export function Workspace({
  directory,
  selectedSpace,
  refreshTerminals,
  leading,
  notices,
}: {
  directory: TerminalDirectory;
  /** 侧栏 Spaces 里选中的 Space（地址栏里的 `space`）；没选时显示第一个 core 的第一个 Space。 */
  selectedSpace: { coreId: string; spaceId: string } | undefined;
  refreshTerminals: () => void;
  /** 标签栏最左侧的控件（侧栏收起后的展开按钮）。 */
  leading: ReactNode;
  /** 窗格区顶部的提示（连接错误、新设备等）。 */
  notices: ReactNode;
}) {
  const core =
    directory.cores.find(({ coreId }) => coreId === selectedSpace?.coreId) ?? directory.cores[0];
  if (!core)
    return (
      <WorkspaceFrame tabs={null} tools={null} leading={leading} notices={notices}>
        <p className="workspace-empty">这台电脑上还没有 core。</p>
      </WorkspaceFrame>
    );
  return (
    <CoreWorkspace
      key={core.coreId}
      environmentId={directory.environmentId}
      core={core}
      spaceId={selectedSpace?.coreId === core.coreId ? selectedSpace.spaceId : undefined}
      refreshTerminals={refreshTerminals}
      leading={leading}
      notices={notices}
    />
  );
}

/** 标签栏 + 窗格区两块，落在工作台壳的 grid 区域里。 */
function WorkspaceFrame({
  tabs,
  tools,
  leading,
  notices,
  children,
}: {
  tabs: ReactNode;
  /** 标签栏右侧作用于焦点窗格的按钮（拆分）。 */
  tools: ReactNode;
  leading: ReactNode;
  notices: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <section className="workbench-tabs" aria-label="标签栏">
        {leading}
        {tabs}
        <div className="workbench-tabs-fill" />
        {tools}
      </section>
      <div className="workbench-panes">
        {notices}
        {children}
      </div>
    </>
  );
}

function CoreWorkspace({
  environmentId,
  core,
  spaceId,
  refreshTerminals,
  leading,
  notices,
}: {
  environmentId: string;
  core: Core;
  spaceId: string | undefined;
  refreshTerminals: () => void;
  leading: ReactNode;
  notices: ReactNode;
}) {
  const { layout, edit } = useLayout(environmentId, core.coreId);
  const { inbox } = useInbox();
  // Space 由侧栏经地址栏选；这里只记每个 Space 里选的标签。
  const [selection, select] = useState<{ spaceId: string; tabId?: string }>({ spaceId: "" });
  const [expandedPane, expand] = useState<string>();
  const [focusedPane, focusPane] = useState<string>();

  const spaces = layout.data?.value?.spaces ?? [];
  const space = spaces.find(({ id }) => id === spaceId) ?? spaces[0];
  // 没起名时的展示名与侧栏 Spaces 一致：Space N、标签 N。
  const spaceName = space && (space.name?.trim() || `Space ${spaces.indexOf(space) + 1}`);
  const tab =
    (selection.spaceId === space?.id
      ? space.tabs.find(({ id }) => id === selection.tabId)
      : undefined) ?? space?.tabs[0];
  const disabled = !layout.data || layout.isError || edit.isPending;
  const expanded =
    tab && expandedPane && containsPane(tab.root, expandedPane) ? expandedPane : undefined;
  // 没点过任何窗格时，焦点落在第一个窗格。
  const focused =
    tab && (focusedPane && containsPane(tab.root, focusedPane) ? focusedPane : firstPane(tab.root));
  const focusedNode = tab && focused ? findPane(tab.root, focused) : undefined;
  const live = core.terminals.filter(({ state }) => state === "live");

  function submit(intent: LayoutIntent, onApplied?: () => void) {
    if (!layout.data || disabled) return;
    edit.mutate(
      { version: layout.data.version, intent },
      {
        onSuccess: ({ obsolete }) => {
          if (obsolete) return;
          onApplied?.();
          if (intent.kind !== "split-pane") return;
          focusPane(layoutIds(intent).paneId);
          expand(undefined);
        },
      },
    );
  }

  /**
   * 新窗格放哪个终端：先找这个标签里还没显示的运行中终端，没有就和焦点窗格显示同一个终端（焦点窗格的终端已不在时取第一个运行中的）。
   * 新建终端（ADR-0008 的 create-terminal，SIGO-111）上线后拆分改为新建。
   */
  function terminalForSplit() {
    if (!tab) return undefined;
    const shown = new Set(paneTerminals(tab.root));
    const current = focusedNode?.content?.terminal;
    return (
      live.find(({ address }) => !shown.has(address))?.address ??
      live.find(({ address }) => address === current)?.address ??
      live[0]?.address
    );
  }

  const canSplit = !disabled && focusedNode?.type === "block" && !!terminalForSplit();

  function split(direction: "right" | "down") {
    const terminal = terminalForSplit();
    if (!space || !tab || !focused || focusedNode?.type !== "block" || !terminal) return;
    submit({
      kind: "split-pane",
      spaceId: space.id,
      tabId: tab.id,
      paneId: focused,
      id: crypto.randomUUID(),
      terminal,
      direction,
    });
  }

  function close(paneId: string) {
    if (space && tab) submit({ kind: "close-pane", spaceId: space.id, tabId: tab.id, paneId });
  }

  useShortcut("split-right", () => split("right"));
  useShortcut("split-down", () => split("down"));
  useShortcut("close-pane", () => {
    if (focused && focusedNode?.type === "block") close(focused);
  });

  function selectTab(tabId: string) {
    if (!space) return;
    select({ spaceId: space.id, tabId });
    expand(undefined);
  }

  /** 关掉选中的标签后选它右边的（没有就左边的），和浏览器标签一致。 */
  function closeTab(tabId: string) {
    if (!space) return;
    const index = space.tabs.findIndex(({ id }) => id === tabId);
    const neighbour = space.tabs[index + 1] ?? space.tabs[index - 1];
    submit({ kind: "close-tab", spaceId: space.id, tabId }, () => {
      if (tabId === tab?.id && neighbour) selectTab(neighbour.id);
    });
  }

  const tabBar = space && spaceName && (
    <WorkspaceTabBar
      space={{ name: spaceName }}
      tabs={space.tabs.map(({ id, name, root }, index) => ({
        id,
        name: name?.trim() || `标签 ${index + 1}`,
        status: tabStatus(root, { environmentId, coreId: core.coreId }, inbox?.entries ?? []),
      }))}
      selectedTabId={tab?.id}
      disabled={disabled}
      onSelect={selectTab}
      onRename={({ tabId }, name) =>
        submit({ kind: "rename", spaceId: space.id, ...(tabId && { tabId }), name })
      }
      onClose={closeTab}
      onMove={(tabId, index) => submit({ kind: "move-tab", spaceId: space.id, tabId, index })}
    />
  );
  const tools = space && (
    <>
      <SplitButton
        label="向右拆分"
        hint={shortcutHint("split-right")}
        icon={<SquareSplitHorizontal aria-hidden="true" />}
        disabled={!canSplit}
        onClick={() => split("right")}
      />
      <SplitButton
        label="向下拆分"
        hint={shortcutHint("split-down")}
        icon={<SquareSplitVertical aria-hidden="true" />}
        disabled={!canSplit}
        onClick={() => split("down")}
      />
    </>
  );

  return (
    <WorkspaceFrame tabs={tabBar} tools={tools} leading={leading} notices={notices}>
      {layout.isPending && (
        <p role="status" className="workspace-empty">
          正在读取布局…
        </p>
      )}
      {layout.isError && (
        <Alert variant="destructive">
          <AlertDescription>读不到布局，正在重试…</AlertDescription>
        </Alert>
      )}
      {edit.isError && (
        <Alert variant="destructive">
          <AlertDescription>
            <span>布局改动没有确认。</span>
            <Button
              type="button"
              variant="secondary"
              size="small"
              disabled={disabled}
              onClick={() => edit.variables && submit(edit.variables.intent)}
            >
              重试
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {edit.data?.obsolete && <p role="status">布局已在别的设备上改动，请重新选择窗格或标签。</p>}
      {layout.data && !space && <p className="workspace-empty">这台电脑上还没有 Space。</p>}
      {space && tab && (
        <div className="workspace-tree">
          <LayoutTree
            key={tab.id}
            node={tab.root}
            expanded={expanded}
            renderPane={(node) => {
              const address = node.type === "block" ? node.content?.terminal : undefined;
              const viewportKey = `sigo:viewport:${JSON.stringify([environmentId, core.coreId, tab.id, node.id, address])}`;
              return (
                <WorkspacePane
                  key={viewportKey}
                  viewportKey={viewportKey}
                  node={node}
                  reference={{ environmentId, coreId: core.coreId, address: address ?? "" }}
                  entry={core.terminals.find((item) => item.address === address)}
                  inbox={inbox?.entries ?? []}
                  focused={focused === node.id}
                  expanded={expanded === node.id}
                  onFocus={() => focusPane(node.id)}
                  onToggleExpand={() => expand(expanded ? undefined : node.id)}
                  closeDisabled={disabled}
                  onClose={() => close(node.id)}
                  refreshTerminals={refreshTerminals}
                />
              );
            }}
          />
        </div>
      )}
    </WorkspaceFrame>
  );
}

function SplitButton({
  label,
  hint,
  icon,
  disabled,
  onClick,
}: {
  label: string;
  hint: string;
  icon: ReactNode;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="small"
      iconOnly
      aria-label={label}
      title={`${label} ${hint}`}
      disabled={disabled}
      onClick={onClick}
    >
      {icon}
    </Button>
  );
}

function WorkspacePane({
  viewportKey,
  node,
  reference,
  entry,
  inbox,
  focused,
  expanded,
  onFocus,
  onToggleExpand,
  closeDisabled,
  onClose,
  refreshTerminals,
}: {
  viewportKey: string;
  node: LayoutNode;
  reference: { environmentId: string; coreId: string; address: string };
  entry: Core["terminals"][number] | undefined;
  /** Inbox 条目：标题栏的状态图标、agent 名和等你回复条都从这里取。 */
  inbox: readonly InboxEntry[];
  focused: boolean;
  expanded: boolean;
  onFocus: () => void;
  onToggleExpand: () => void;
  closeDisabled: boolean;
  onClose: () => void;
  refreshTerminals: () => void;
}) {
  const [fontSize, setFontSize] = usePaneFontSize(`${viewportKey}:font`);
  const { address } = reference;
  const live = entry?.state === "live" && !!address;
  const reported = address ? paneEntry(inbox, reference) : undefined;
  const attention = address ? paneAttention(inbox, reference) : undefined;
  const title = node.title || reported?.title || entry?.name || entry?.title || address || "窗格";
  const menu = {
    expanded,
    onToggleExpand,
    ...(live && { font: { size: fontSize, onChange: setFontSize } }),
    ...(node.type === "block" && { close: { disabled: closeDisabled, onClose } }),
  };
  // 标题栏依次是状态图标、标题、副标题、列×行、控制胶囊（Main 画板），最右是窗格菜单。
  function frame(chrome: TerminalChrome | undefined, content: ReactNode) {
    return (
      <PaneContextMenu {...menu}>
        <PaneFrame
          className="layout-pane"
          focused={focused}
          title={
            <PaneHeading
              status={reported?.group ?? "idle"}
              title={title}
              agent={reported?.agent ?? null}
            />
          }
          onFocusCapture={onFocus}
          onPointerDownCapture={onFocus}
          actions={
            <>
              {chrome?.grid}
              {chrome?.control}
              <PaneMenuButton {...menu} />
            </>
          }
          footer={attention && <PaneAttentionBar {...attention} />}
        >
          {content}
        </PaneFrame>
      </PaneContextMenu>
    );
  }
  return live ? (
    <TerminalObserver
      viewportKey={viewportKey}
      paneFontSize={fontSize}
      reference={reference}
      title={title}
      onConnectionEnd={refreshTerminals}
      frame={frame}
    />
  ) : (
    frame(undefined, <p role="status">{address ? `终端已不可用（${address}）` : "窗格没有内容"}</p>)
  );
}

/** 布局树里第一个窗格（深度优先）。 */
function firstPane(node: LayoutNode): string {
  if (node.type === "row" || node.type === "column") {
    const [child] = node.children ?? [];
    return child ? firstPane(child) : node.id;
  }
  return node.id;
}

function findPane(node: LayoutNode, paneId: string): LayoutNode | undefined {
  if (node.type === "row" || node.type === "column") {
    for (const child of node.children ?? []) {
      const found = findPane(child, paneId);
      if (found) return found;
    }
    return undefined;
  }
  return node.id === paneId ? node : undefined;
}

function containsPane(node: LayoutNode, paneId: string): boolean {
  return findPane(node, paneId) !== undefined;
}

function LayoutTree({
  node,
  expanded,
  renderPane,
}: {
  node: LayoutNode;
  expanded: string | undefined;
  renderPane: (node: LayoutNode) => ReactNode;
}) {
  const hidden = !!expanded && !containsPane(node, expanded);
  const weight = node.size?.weight;
  const style = typeof weight === "number" && weight > 0 ? { flexGrow: weight } : undefined;
  if (node.type === "row" || node.type === "column") {
    return (
      <div className={`layout-branch layout-${node.type}`} hidden={hidden} style={style}>
        {node.children?.map((child) => (
          <LayoutTree key={child.id} node={child} expanded={expanded} renderPane={renderPane} />
        ))}
      </div>
    );
  }
  return (
    <div className="layout-leaf" hidden={hidden} style={style}>
      {renderPane(node)}
    </div>
  );
}
