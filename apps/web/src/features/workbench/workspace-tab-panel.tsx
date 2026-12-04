import type { RepositoryProjection } from "@sigo/environment/contract";
import type { LayoutNode } from "@sigo/layout/contract";
import type { ControlHolder, TerminalDirectory } from "@sigo/terminals/contract";
import { useMutation } from "@tanstack/react-query";
import { memo, useLayoutEffect, useRef, type ReactNode } from "react";

import { PaneCard } from "../../ui/index.ts";
import { rerunTerminal } from "../environment/environment-api.ts";
import { tabKey, type CanvasStage } from "./canvas-stage.ts";
import { useCoreLink } from "./core-link.ts";
import {
  findPane,
  focusedDivider,
  LayoutTree,
  type DividerTarget,
  type SplitPreview,
  type SplitResize,
} from "./layout-tree.tsx";
import {
  isMachineTargetIdentityMismatch,
  isMachineTargetOffline,
  machineTargetPaneBarText,
} from "./machine-target-status.ts";
import { PaneAttentionBar, PaneExitBar } from "./pane-chrome.tsx";
import { usePaneInbox } from "./pane-inbox.ts";
import { PaneContextMenu, PaneMenuButton, type PaneMenuProps } from "./pane-menu.tsx";
import { agentLabel } from "./pane-status.ts";
import { paneTerminals } from "./tab-status.ts";
import { TerminalObserver, type TargetLoss, type TerminalChrome } from "./terminal-observer.tsx";
import { countPanelCommit } from "./terminal-test-hooks.ts";
import { useNow } from "./use-now.ts";
import { usePaneFontSize } from "./use-pane-font-size.ts";
import { useComputerClient } from "./workbench-context.ts";
import type { PanePosition } from "./workspace-position.ts";
import { worktreeNameAt } from "./worktree-rows.ts";

// 一个标签的窗格区（单画布舞台上的一棵布局树）。全部 Space 的全部标签常挂（ADR-0028），点击切换时只有换进、换出
// 前台的两个标签要重渲染（SIGO-298）：这里的 props 只放这个标签自己的值（后台标签的焦点、放大、调整都是常量），
// 回调经稳定的 `PaneActions` 走，组件用 `memo` 包住——63 个常挂终端规模下，整树重渲染一次 12–21 ms（生产构建，
// 日常 core 实测 `.scratch/sigo-282/real-core-bench`），React Compiler 只记忆组件内部，挡不住父组件对每个标签重建元素。

type Terminal = TerminalDirectory["cores"][number]["terminals"][number];
type Machine = NonNullable<TerminalDirectory["cores"][number]["machine"]>;

/** 窗格对工作区的操作：工作区每次提交后换上最新实现，引用本身不变（标签面板的 memo 才不会因回调失效）。 */
export interface PaneActionHandlers {
  focus(paneId: string): void;
  toggleZoom(paneId: string): void;
  close(paneId: string): void;
  end(paneId: string): void;
  viewers(paneId: string, viewers: readonly ControlHolder[]): void;
  startResize(root: LayoutNode, paneId: string): void;
  /** 键盘调整分隔线（返回是否开始了调整）。 */
  adjust(target: DividerTarget, element: HTMLElement): boolean;
  resizeSplit(spaceId: string, tabId: string, change: SplitResize): void;
  refreshTerminals(): void;
  refreshLayout(): void;
}

const IDLE: PaneActionHandlers = {
  focus: () => undefined,
  toggleZoom: () => undefined,
  close: () => undefined,
  end: () => undefined,
  viewers: () => undefined,
  startResize: () => undefined,
  adjust: () => false,
  resizeSplit: () => undefined,
  refreshTerminals: () => undefined,
  refreshLayout: () => undefined,
};

export class PaneActions implements PaneActionHandlers {
  #handlers = IDLE;

  /** 工作区每次提交时调（插入阶段）：之后的事件与子组件 effect 用这次渲染的实现。 */
  update(handlers: PaneActionHandlers): void {
    this.#handlers = handlers;
  }

  focus = (paneId: string) => this.#handlers.focus(paneId);
  toggleZoom = (paneId: string) => this.#handlers.toggleZoom(paneId);
  close = (paneId: string) => this.#handlers.close(paneId);
  end = (paneId: string) => this.#handlers.end(paneId);
  viewers = (paneId: string, viewers: readonly ControlHolder[]) =>
    this.#handlers.viewers(paneId, viewers);
  startResize = (root: LayoutNode, paneId: string) => this.#handlers.startResize(root, paneId);
  adjust = (target: DividerTarget, element: HTMLElement) => this.#handlers.adjust(target, element);
  resizeSplit = (spaceId: string, tabId: string, change: SplitResize) =>
    this.#handlers.resizeSplit(spaceId, tabId, change);
  refreshTerminals = () => this.#handlers.refreshTerminals();
  refreshLayout = () => this.#handlers.refreshLayout();
}

/** agent 终端的「对话」置灰原因：对话记录读取（ADR-0012 数据层）还没接上。 */
const CHAT_NOT_CONNECTED_REASON = "Chat history is not available for this agent yet";

export interface TabPanelProps {
  environmentId: string;
  coreId: string;
  spaceId: string;
  tab: { id: string; root: LayoutNode };
  /** 单画布舞台（SIGO-286）：这棵树的卡片位置由布局引擎给。 */
  stage: CanvasStage | undefined;
  layoutVersion: number | undefined;
  /** 标签在前台。 */
  visible: boolean;
  /** 前台且页面可见、core 连着：窗格可以获得注意（接管）。后台标签恒为 false。 */
  live: boolean;
  /** 前台标签的焦点窗格；后台标签为 undefined。 */
  focused: string | undefined;
  /** 前台标签里放大的窗格。 */
  expanded: string | undefined;
  /** 前台标签且能放大。 */
  canZoom: boolean;
  /** 前台标签且能调整分隔线。 */
  adjustable: boolean;
  splitPreview: SplitPreview | undefined;
  /** 布局不能编辑（保存中、读不到）。 */
  disabled: boolean;
  terminals: readonly Terminal[];
  repository: RepositoryProjection | undefined;
  /** 本机 core 断开后恢复的次数：换 key 重新挂载窗格。 */
  recoveries: number;
  /** 这个 core 是 `hc machine` 目标时的目标状态：单目标掉线只暂停这些窗格（SIGO-259）。 */
  machine: Machine | undefined;
  /** 该机器目标断开后恢复的次数：只换这些窗格的 key 重新附着。 */
  machineRecoveries: number;
  actions: PaneActions;
}

export const WorkspaceTabPanel = memo(function WorkspaceTabPanel({
  environmentId,
  coreId,
  spaceId,
  tab,
  stage,
  layoutVersion,
  visible,
  live,
  focused,
  expanded,
  canZoom,
  adjustable,
  splitPreview,
  disabled,
  terminals,
  repository,
  recoveries,
  machine,
  machineRecoveries,
  actions,
}: TabPanelProps) {
  const host = useRef<HTMLDivElement>(null);
  const { root } = tab;
  // 单画布：标签树、放大窗格与可见性交给布局引擎，在 React 提交 DOM 的同一个任务里重排卡片与画布。
  const key = tabKey(spaceId, tab.id);
  useLayoutEffect(() => {
    countPanelCommit(`${spaceId}:${tab.id}`);
    const element = host.current;
    if (!stage || !element) return;
    stage.setTab(key, { root, expanded, presented: visible, element });
  });
  useLayoutEffect(() => {
    if (!stage) return;
    return () => stage.removeTab(key);
  }, [stage, key]);
  const expected = paneTerminals((expanded && findPane(root, expanded)) || root).length;
  return (
    <div
      ref={host}
      className="workspace-tree"
      hidden={!visible}
      inert={!visible}
      aria-hidden={!visible || undefined}
      data-scene-expected={expected}
      data-scene-space={spaceId}
      data-scene-tab={tab.id}
      data-scene-layout={layoutVersion}
      data-panes={paneDensity(paneIds(root).length)}
      data-engine-layout={stage ? "" : undefined}
    >
      <LayoutTree
        node={root}
        engine={stage && { stage, tab: key }}
        expanded={expanded}
        resizeDisabled={disabled}
        preview={splitPreview}
        onAdjust={(target, element) => adjustable && actions.adjust(target, element)}
        onResize={(change) => actions.resizeSplit(spaceId, tab.id, change)}
        renderPane={(node) => {
          const address = node.type === "block" ? node.content?.terminal : undefined;
          const viewportKey = `sigo:viewport:${JSON.stringify([environmentId, coreId, tab.id, node.id, address])}`;
          return (
            <WorkspacePane
              // 本机 core 或该机器目标断开后恢复：换 key 重新挂载，窗格重新连上终端流。
              key={`${viewportKey}:${recoveries}:${machineRecoveries}`}
              viewportKey={viewportKey}
              node={node}
              reference={{ environmentId, coreId, address: address ?? "" }}
              entry={terminals.find((item) => item.address === address)}
              machineTarget={machine && { machine, recoveries: machineRecoveries }}
              repository={repository}
              focused={focused === node.id}
              pane={{ spaceId, tabId: tab.id, paneId: node.id }}
              expanded={expanded === node.id}
              zoomDisabled={!canZoom}
              resize={
                visible && !expanded
                  ? {
                      disabled: !adjustable || !focusedDivider(root, node.id),
                      onStart: () => actions.startResize(root, node.id),
                    }
                  : undefined
              }
              visible={live}
              onFocus={() => actions.focus(node.id)}
              onToggleExpand={() => actions.toggleZoom(node.id)}
              closeDisabled={disabled}
              onClose={() => actions.close(node.id)}
              onEnd={() => actions.end(node.id)}
              refreshTerminals={actions.refreshTerminals}
              refreshLayout={actions.refreshLayout}
              onViewers={(viewers) => actions.viewers(node.id, viewers)}
            />
          );
        }}
      />
    </div>
  );
});

function WorkspacePane({
  viewportKey,
  node,
  reference,
  entry,
  machineTarget,
  repository,
  focused,
  visible,
  pane,
  expanded,
  zoomDisabled,
  resize,
  onFocus,
  onToggleExpand,
  closeDisabled,
  onClose,
  onEnd,
  refreshTerminals,
  refreshLayout,
  onViewers,
}: {
  viewportKey: string;
  node: LayoutNode;
  reference: { environmentId: string; coreId: string; address: string };
  entry: Terminal | undefined;
  /** 仅当窗格属于 `hc machine` 目标时传入，用于单目标断线隔离与独立恢复重附着。 */
  machineTarget: { machine: Machine; recoveries: number } | undefined;
  /** 当前 Space 所在仓库的投影；副标题的 worktree 和后续 F5 数据从这里取。 */
  repository: RepositoryProjection | undefined;
  focused: boolean;
  visible: boolean;
  pane: PanePosition;
  expanded: boolean;
  zoomDisabled: boolean;
  resize: { disabled: boolean; onStart: () => void } | undefined;
  onFocus: () => void;
  onToggleExpand: () => void;
  closeDisabled: boolean;
  onClose: () => void;
  /** 结束终端（不只是关窗格）。 */
  onEnd: () => void;
  refreshTerminals: () => void;
  /** 重新运行后环境已把窗格改放新终端，立刻重读布局。 */
  refreshLayout: () => void;
  onViewers: (viewers: readonly ControlHolder[]) => void;
}) {
  const { address } = reference;
  const live = entry?.state === "live" && !!address;
  const font = usePaneFontSize(`${viewportKey}:font`, live && visible && focused);
  // 进程已退出（DeskStatePanes）：保留画面，底部给退出码、「重新运行」和「关闭窗格」。
  const exited = entry?.state === "finished" && !!address;
  const coreLink = useCoreLink();
  const now = useNow();
  const machine = machineTarget?.machine;
  const targetLoss: TargetLoss | undefined =
    machine && isMachineTargetOffline(machine)
      ? {
          scope: "machine_target",
          name: machine.name,
          state: machine.state,
          since: machine.since,
          message: machineTargetPaneBarText(machine, now),
          allowRetry: !isMachineTargetIdentityMismatch(machine),
          retry: refreshTerminals,
        }
      : undefined;
  const lost = Boolean(coreLink.computer) || Boolean(targetLoss);
  const client = useComputerClient(reference.environmentId);
  const rerun = useMutation({
    mutationFn: () => rerunTerminal(client, reference),
    // 新终端由环境写进布局：重读布局后窗格换成新终端（换 key 重新挂载），目录也跟着刷新。
    onSuccess: () => {
      refreshLayout();
      refreshTerminals();
    },
  });
  // Inbox 条目：标题栏的状态图标、agent 名和等你回复条都从这里取；只订阅这个终端的那一份。
  const { entry: reported, attention } = usePaneInbox(reference);
  // 已上报的终端用 Inbox 里的前台 cwd（跟着 cd 变）；普通终端退回目录里的 cwd。
  const worktree = worktreeNameAt(repository, reported?.cwd ?? entry?.cwd);
  const title = node.title || reported?.title || entry?.name || entry?.title || address || "Pane";
  const menu: PaneMenuProps = {
    expanded,
    zoomDisabled,
    onToggleExpand,
    ...(resize && { resize }),
    ...(live && { font }),
    ...(node.type === "block" && {
      close: { disabled: closeDisabled, onClose },
      end: { disabled: closeDisabled || !address, onEnd },
    }),
    // 对话视图的数据层（ADR-0012）还没接上：菜单里「对话」置灰写原因，不隐藏。
    ...(live && {
      view: {
        current: "terminal",
        chatAvailable: false,
        reason: reported?.agent
          ? CHAT_NOT_CONNECTED_REASON
          : "Regular terminals have no chat history",
        onView: () => undefined,
      },
    }),
  };
  // 头部只有一行（对齐 Herdr App）：状态图标、标题、副标题、控制提示，最右是窗格菜单；`终端 | 对话` 在菜单里。
  function frame(chrome: TerminalChrome | undefined, content: ReactNode) {
    const offline = !exited && lost && Boolean(chrome?.footer);
    return (
      <PaneContextMenu {...menu}>
        <PaneCard
          className="layout-pane"
          // 底部状态条的种类：舞台给从没显示过的后台窗格借同外观的留边，预定尺寸才对（SIGO-296）。
          data-pane-chrome={
            exited ? "exit" : chrome?.footer ? "footer" : attention ? "attention" : ""
          }
          focused={focused}
          status={exited ? "exited" : (reported?.group ?? "idle")}
          title={title}
          meta={
            offline
              ? (targetLoss?.name ?? coreLink.computer?.name ?? "")
              : [agentLabel(reported?.agent ?? null), worktree]
                  .filter((part): part is string => Boolean(part))
                  .join(" · ")
          }
          offline={offline}
          // 窗格菜单收起时 Radix 把焦点还给 `⋯`；那不算用户聚焦这个窗格，否则刚点了别的窗格会被拉回来。
          onFocusCapture={(event) => {
            if (!isPaneMenuTrigger(event.target)) onFocus();
          }}
          onPointerDownCapture={onFocus}
          actions={
            (chrome?.grid || chrome?.control) && (
              <>
                {chrome?.grid}
                {chrome?.control}
              </>
            )
          }
          menu={<PaneMenuButton {...menu} />}
          notice={chrome?.banner}
          footer={
            exited ? (
              <PaneExitBar
                code={entry.exitCode ?? null}
                at={entry.finishedAt ?? null}
                rerunning={rerun.isPending}
                rerunError={rerun.isError}
                onRerun={() => rerun.mutate()}
                closeDisabled={closeDisabled}
                onClose={onClose}
              />
            ) : (
              chrome?.footer || (attention && <PaneAttentionBar {...attention} />)
            )
          }
        >
          {content}
        </PaneCard>
      </PaneContextMenu>
    );
  }
  return live || exited ? (
    <TerminalObserver
      viewportKey={viewportKey}
      paneFontSize={font.size}
      reference={reference}
      title={title}
      inboxEntry={reported}
      onConnectionEnd={coreLink.probeEnvironment ?? refreshTerminals}
      frame={frame}
      cardFocused={focused}
      visible={visible}
      exited={exited}
      pane={pane}
      onViewers={onViewers}
      targetLoss={targetLoss}
      recovered={(machineTarget?.recoveries ?? 0) > 0}
    />
  ) : (
    frame(
      undefined,
      <p role="status">{address ? `Terminal unavailable (${address})` : "Empty pane"}</p>,
    )
  );
}

function isPaneMenuTrigger(target: EventTarget) {
  return target instanceof Element && target.closest("[data-pane-menu]") !== null;
}

/** 卡片间距档（决策 0022）：超过 4 个窗格收紧间距保列数；一个窗格也是卡片。 */
function paneDensity(count: number): "cards" | "dense" {
  return count > 4 ? "dense" : "cards";
}

/** 布局树里所有窗格的 id（深度优先）。 */
export function paneIds(node: LayoutNode): string[] {
  if (node.type === "row" || node.type === "column") return (node.children ?? []).flatMap(paneIds);
  return [node.id];
}
