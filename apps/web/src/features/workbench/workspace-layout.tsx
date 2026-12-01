import type { RepositoryProjection } from "@sigo/environment/contract";
import { spaceName as resolveSpaceName } from "@sigo/layout/client";
import { layoutIds, type LayoutIntent, type LayoutNode } from "@sigo/layout/contract";
import type { ControlHolder, InboxEntry, TerminalDirectory } from "@sigo/terminals/contract";
import { useMutation } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { SquareSplitHorizontal, SquareSplitVertical } from "lucide-react";
import {
  use,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
  type ReactNode,
} from "react";

import { Alert, AlertDescription, Button, PaneCard } from "../../ui/index.ts";
import { rerunTerminal } from "../environment/environment-api.ts";
import { useComputerInbox } from "../inbox/inbox-api.ts";
import { useComputers } from "./computers.ts";
import { useCoreLink } from "./core-link.ts";
import { captureFocus, returnFocus } from "./focus-return.ts";
import { clearFocusedTerminal, publishFocusedTerminal } from "./focused-terminal.ts";
import { useLayout, useLayoutPushAvailable } from "./layout-api.ts";
import { layoutReadable, showsLayoutError } from "./layout-status.ts";
import { containsPane, findPane, LayoutTree } from "./layout-tree.tsx";
import { dialogComputers, type PlacementChoice } from "./new-terminal.ts";
import { NewTerminalDialog, type CreatedTerminal } from "./new-terminal.tsx";
import { PaneAttentionBar, PaneExitBar } from "./pane-chrome.tsx";
import { PaneContextMenu, PaneMenuButton, usePaneFontSize } from "./pane-menu.tsx";
import {
  pendingPaneFocus,
  requestPaneFocus,
  subscribePaneFocusRequests,
  useProvideSplitBeside,
} from "./pane-requests.ts";
import { agentLabel, paneAttention, paneEntry } from "./pane-status.ts";
import { retainedTabLimits, spaceEntryTab, useRetainedTabs } from "./retained-tabs.ts";
import { discardCachedScene } from "./scene-cache.ts";
import { ScenePriority } from "./scene-hints.ts";
import { canvasPixels, sceneBudgetMessage } from "./scene-resources.ts";
import { sceneSizeAuthorities } from "./scene-size-authority.ts";
import { sceneTiming } from "./scene-timing.ts";
import { shortcutHint, useShortcut } from "./shortcuts.ts";
import { paneTerminals, tabStatus } from "./tab-status.ts";
import { TerminalObserver, type TerminalChrome } from "./terminal-observer.tsx";
import { useOpenWorkspace } from "./use-open-workspace.ts";
import { useScenePrewarm } from "./use-scene-prewarm.ts";
import { focusScene, useScenePublication } from "./use-scene-publication.ts";
import { useSceneWindowPixels } from "./use-scene-window.ts";
import { PreparingScene, useSceneState } from "./use-space-switch.ts";
import { focusedBranchLabel, viewerNames } from "./viewer-presence.ts";
import { WindowSceneRole, WindowPane, WindowCandidate, useWindowScene } from "./window-scene.ts";
import { useComputerClient, useWorkbench } from "./workbench-context.ts";
import { spaceLink } from "./workbench-links.ts";
import { ViewerPresence, WorkbenchStatusBar } from "./workbench-status.tsx";
import {
  useWorkspacePosition,
  type PanePosition,
  type SpaceTabTarget,
} from "./workspace-position.ts";
import { WorkspaceTabBar } from "./workspace-tabs.tsx";
import { worktreeNameAt } from "./worktree-rows.ts";

// 工作台的标签栏和窗格区（MainCards 画板主区，路线文档线 G）。当前 core 由侧栏选中的 Space 决定；
// 选中的标签、焦点窗格和展开的窗格是本机视图状态，放在这一层，标签栏、窗格和快捷键共用，不写进布局。

type Core = TerminalDirectory["cores"][number];
type TabSelection = { spaceId: string; tabId?: string; paneId?: string | undefined };

/** agent 终端的「对话」置灰原因：对话记录读取（ADR-0012 数据层）还没接上。 */
const CHAT_NOT_CONNECTED_REASON = "还读不到这个 agent 的对话记录";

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
      <WorkspaceFrame
        tabs={null}
        tools={null}
        leading={leading}
        notices={notices}
        status={<WorkbenchStatusBar directory={directory} />}
      >
        <p className="workspace-empty">这台电脑上还没有 core。</p>
      </WorkspaceFrame>
    );
  return (
    <CoreWorkspace
      key={JSON.stringify([directory.environmentId, core.coreId])}
      directory={directory}
      core={core}
      spaceId={selectedSpace?.coreId === core.coreId ? selectedSpace.spaceId : undefined}
      refreshTerminals={refreshTerminals}
      leading={leading}
      notices={notices}
    />
  );
}

/** 标签栏 + 窗格区 + 状态栏三块，落在工作台壳的 grid 区域里。 */
function WorkspaceFrame({
  panes,
  tabs,
  tools,
  leading,
  notices,
  status,
  children,
}: {
  panes?: RefObject<HTMLDivElement | null>;
  tabs: ReactNode;
  /** 标签栏右侧作用于焦点窗格的按钮（拆分）。 */
  tools: ReactNode;
  leading: ReactNode;
  notices: ReactNode;
  /** 底部状态栏：焦点终端的分支在这一层才知道。 */
  status: ReactNode;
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
      <div className="workbench-panes" ref={panes}>
        {notices}
        {children}
      </div>
      {status}
    </>
  );
}

function CoreWorkspace({
  directory,
  core,
  spaceId,
  refreshTerminals,
  leading,
  notices,
}: {
  directory: TerminalDirectory;
  core: Core;
  spaceId: string | undefined;
  refreshTerminals: () => void;
  leading: ReactNode;
  notices: ReactNode;
}) {
  const { environmentId } = directory;
  const priority = use(ScenePriority);
  const stagedPane = use(WindowPane);
  const windowRole = use(WindowSceneRole);
  // 本机环境连接下「这台电脑」是另一个窗格（桌面、本机浏览器）。
  const onThisComputer = useWorkbench().localEnvironmentId !== undefined;
  const navigate = useNavigate();
  const openWorkspace = useOpenWorkspace();
  const client = useComputerClient(environmentId);
  // 本机 core 断开时由工作台横幅说明，布局读不到的提示不再重复。
  const coreLink = useCoreLink();
  // 电脑或机器不可达时不轮询布局，恢复后由 coreLink 和 machine.state 重新启用（SIGO-195 review A5）。
  const {
    layout,
    edit,
    refresh: refreshLayout,
  } = useLayout(client, core.coreId, !coreLink.lost && layoutReadable("online", core.machine));
  // 新建终端可以落在账号下其他在线电脑上（F6b）；建好后经 router 换到那台电脑的工作台。
  const { computers } = useComputers(directory);
  const { inbox } = useComputerInbox(environmentId);
  // Space 由侧栏经地址栏选；这里只记每个 Space 里选的标签。从终端页或别的 core 新建终端后换到这里时，
  // 选中等着拿焦点的新窗格所在的标签（布局读到前还不知道是哪个标签，按窗格 id 记）。
  const [selection, setSelection] = useState<
    TabSelection & { remembered: ReadonlyMap<string, string> }
  >(() => {
    const request = pendingPaneFocus(environmentId, core.coreId, spaceId);
    return {
      spaceId: stagedPane?.spaceId ?? request?.target?.spaceId ?? "",
      ...(request?.target && { tabId: request.target.tabId }),
      ...(stagedPane?.tabId && { tabId: stagedPane.tabId }),
      paneId: stagedPane?.paneId ?? request?.paneId,
      remembered: new Map(),
    };
  });
  const [expandedPane, expand] = useState<string>();
  const [focusedPane, focusPane] = useState(
    () => stagedPane?.paneId ?? pendingPaneFocus(environmentId, core.coreId, spaceId)?.paneId,
  );
  const [previousTarget, setPreviousTarget] = useState(stagedPane);
  if (stagedPane !== previousTarget) {
    setPreviousTarget(stagedPane);
    if (stagedPane?.tabId) {
      select({ spaceId: stagedPane.spaceId, tabId: stagedPane.tabId });
      if (stagedPane.paneId) {
        expand(undefined);
        focusPane(stagedPane.paneId);
      }
    }
  }
  // 在场投影（SIGO-115）：各窗格收到的「还有谁在看」，按窗格 id 记；标签栏合并选中标签里的。
  const [paneViewers, setPaneViewers] = useState<Record<string, readonly ControlHolder[]>>({});
  // 新建终端弹窗（ADR-0008）：`+`、⌘T、⌘K 打开时放新标签，拆分按钮和 ⌘D / ⌘⇧D 打开时预选拆分方向。
  const [creating, setCreating] = useState<PlacementChoice>();
  // 打开新建终端弹窗前的焦点；取消时还回去（弹窗没有 Trigger，Radix 自己还不了）。
  const creatingOpener = useRef<HTMLElement | null>(null);

  const spaces = layout.data?.value?.spaces ?? [];
  const space = spaces.find(({ id }) => id === spaceId) ?? spaces[0];
  // 没起名时的展示名与侧栏 Spaces 一致：按检出/首终端落点自动命名，再退回 Space N、标签 N。
  const spaceName = space && resolveSpaceName(space, spaces.indexOf(space), layout.data ?? {});
  const requestedPane = selection.paneId;
  const selectedTab =
    space &&
    (selection.spaceId === space.id ? selection.tabId : selection.remembered.get(space.id));
  const tab =
    space?.tabs.find(({ id }) => id === selectedTab) ??
    (requestedPane
      ? space?.tabs.find(({ root }) => containsPane(root, requestedPane))
      : undefined) ??
    space?.tabs[0];
  const pushAvailable = useLayoutPushAvailable(client, core.coreId);
  // 查询传输失败时，已收到快照的活动推送仍有权更新布局；权限、协议错误继续阻止交接。
  const layoutUnavailable =
    layout.isError && !(layout.data && pushAvailable && layout.error instanceof TypeError);
  const windowScene = useWindowScene();
  const candidate = use(WindowCandidate);
  useLayoutEffect(() => {
    if (!candidate || !windowScene.revalidate(candidate)) return;
    if (layoutUnavailable || coreLink.lost || (core.machine && core.machine.state !== "connected"))
      windowScene.fail(candidate, "工作台连接中断，请重新连接后重试。");
    else if (layout.data && candidate.target?.kind === "workspace" && !layout.isFetching) {
      const target = candidate.target;
      const targetSpace = layout.data.value?.spaces.find((space) => space.id === target.spaceId);
      const targetTab = targetSpace?.tabs.find((tab) => tab.id === target.tabId);
      if (
        !targetSpace ||
        (target.tabId && !targetTab) ||
        (target.paneId && targetTab && !containsPane(targetTab.root, target.paneId))
      )
        windowScene.fail(candidate, "目标 Space、标签或窗格已删除，请重试。");
    }
  }, [
    candidate,
    windowScene,
    layout.data,
    layout.isFetching,
    layoutUnavailable,
    coreLink.lost,
    core.machine,
  ]);
  const disabled = !layout.data || layoutUnavailable || edit.isPending;
  const expanded =
    tab && expandedPane && containsPane(tab.root, expandedPane) ? expandedPane : undefined;
  // 没点过任何窗格时，焦点落在第一个窗格。
  const focused =
    tab && (focusedPane && containsPane(tab.root, focusedPane) ? focusedPane : firstPane(tab.root));
  const focusedNode = tab && focused ? findPane(tab.root, focused) : undefined;
  useWorkspacePosition(
    environmentId,
    core.coreId,
    windowRole === "target" ? undefined : space?.id,
    tab?.id,
    focused,
    expanded,
  );
  const { scene, state: handoff } = useSceneState();
  useEffect(() => {
    if (scene && !coreLink.lost)
      scene.images.retain(new Set(core.terminals.map((terminal) => terminal.address)));
  }, [scene, core.terminals, coreLink.lost]);
  const request = handoff?.request;
  const wanted = spaces.find((s) => s.id === request?.target);
  const resolveTab = useEffectEvent((target: string) => {
    if (space?.id === target) return tab?.id;
    const next = spaces.find((item) => item.id === target);
    const focus = pendingPaneFocus(environmentId, core.coreId, target);
    return (
      focus?.target?.tabId ??
      (focus && next?.tabs.find((candidate) => containsPane(candidate.root, focus.paneId))?.id) ??
      (next && spaceEntryTab(next, selection.remembered)?.id)
    );
  });
  const showTab = useEffectEvent((spaceId: string, tabId: string | undefined) => {
    if (tabId) select({ spaceId, tabId });
    if (space?.id === spaceId && tabId !== tab?.id) expand(undefined);
  });
  useLayoutEffect(
    () =>
      scene?.registerTabs(
        (target) => resolveTab(target),
        (spaceId, tabId) => showTab(spaceId, tabId),
      ),
    [scene],
  );
  const wantedTab = request?.tabId
    ? wanted?.tabs.find((t) => t.id === request.tabId)
    : wanted?.tabs[0];
  const sizing = handoff?.phase === "sizing";
  const preparing = handoff?.phase === "preparing" || sizing;
  const stageTarget = preparing && !handoff?.tryCache;
  const switching = preparing || handoff?.phase === "presenting" || handoff?.phase === "published";
  function resolveEntry(id: string) {
    const target = spaces.find((item) => item.id === id);
    return (target && spaceEntryTab(target, selection.remembered)?.id) ?? "";
  }
  const windowPixels = useSceneWindowPixels(Boolean(scene));
  const panes = useRef<HTMLDivElement>(null);
  const {
    panels,
    resources,
    forget,
    recordCanvasBytes,
    pageVisible,
    duration,
    warming,
    warmTab,
    settleWarmTab,
    releaseWarmPanes,
  } = useRetainedTabs(
    spaces,
    space,
    tab,
    retainedTabLimits[client.target.via],
    coreLink.lost ||
      layoutUnavailable ||
      windowRole !== "active" ||
      (!!priority && (priority.environmentId !== environmentId || priority.coreId !== core.coreId)),
    scene
      ? {
          switching,
          priority:
            priority?.environmentId === environmentId && priority.coreId === core.coreId
              ? {
                  spaceId: priority.spaceId,
                  tabId: priority.tabId ?? resolveEntry(priority.spaceId),
                }
              : undefined,
          prewarm: {
            root: panes,
            ready: handoff?.phase === "idle" && handoff.displayedReady,
            remembered: selection.remembered,
            scope: scene.scope,
          },
          windowPixels,
          layoutVersion: layout.data?.version,
          generation: switching ? request?.generation : undefined,
          target:
            stageTarget && wanted && wantedTab
              ? { spaceId: wanted.id, tabId: wantedTab.id }
              : undefined,
        }
      : undefined,
    scene?.cacheEnabled && !layoutUnavailable,
  );
  const overBudget = switching && resources?.fits === false;
  useLayoutEffect(() => {
    if (!scene || !request || !scene.isCurrent(request)) return;
    if (request.window && !request.window.scene.revalidate(request.window.ticket)) return;
    if (overBudget) scene.fail(request, sceneBudgetMessage);
    else if (coreLink.lost || layoutUnavailable)
      scene.fail(request, "工作台连接中断，请重新连接后重试。");
    else if (layout.data && (!wanted || (request.tabId && !wantedTab)))
      scene.fail(request, "目标 Space 或标签已删除，请重试。");
  }, [
    coreLink.lost,
    layoutUnavailable,
    layout.data,
    overBudget,
    request,
    scene,
    wanted,
    wantedTab,
  ]);
  const lastPhase = useRef(handoff?.phase);
  useLayoutEffect(() => {
    if (
      (lastPhase.current === "preparing" || lastPhase.current === "sizing") &&
      handoff?.displayedReady &&
      !coreLink.lost &&
      handoff.phase !== "preparing" &&
      space
    ) {
      const panel = panes.current?.querySelector(
        `.workspace-tree[data-scene-space="${CSS.escape(space.id)}"]:not([hidden]):not([data-preparing])`,
      );
      if (panel) focusScene(panel);
    }
    lastPhase.current = handoff?.phase;
  }, [handoff, space, coreLink.lost]);
  const windowTarget = request?.window?.ticket.target;
  const targetPane = windowTarget?.kind === "workspace" ? windowTarget.paneId : undefined;
  const wantedExpanded =
    !targetPane && wantedTab && expandedPane ? findPane(wantedTab.root, expandedPane) : undefined;
  const sceneFocus =
    targetPane ??
    wantedExpanded?.id ??
    (wantedTab &&
      (focusedPane && containsPane(wantedTab.root, focusedPane)
        ? focusedPane
        : firstPane(wantedTab.root)));
  useScenePublication(
    panes,
    scene,
    request,
    wantedTab?.id ?? (wanted?.tabs.length === 0 ? "" : undefined),
    wantedTab ? paneTerminals(wantedExpanded || wantedTab.root).length : 0,
    tab ? paneTerminals((expanded && findPane(tab.root, expanded)) || tab.root).length : 0,
    sceneFocus,
    layout.data?.version,
  );

  function select(next: TabSelection) {
    setSelection(({ remembered }) => ({
      ...next,
      remembered: next.tabId ? new Map(remembered).set(next.spaceId, next.tabId) : remembered,
    }));
  }

  // 挂载之后到达的窗格聚焦请求（工作树入口进入已有 Space）：先切到目标窗格所在的标签，
  // 否则主区可能停在另一个标签、目标窗格没挂载，焦点掉到 body 而请求一直残留（SIGO-199 review K3）。
  const onPaneFocusRequest = useEffectEvent(
    (paneId: string, target: SpaceTabTarget | undefined) => {
      if (target) {
        if (target.environmentId !== environmentId || target.coreId !== core.coreId) return;
        expand(undefined);
        if (scene) scene.navigate(target.spaceId, target.tabId);
        else select({ spaceId: target.spaceId, tabId: target.tabId });
        focusPane(paneId);
        return;
      }
      if (!space) return;
      const targetTab = space.tabs.find(({ root }) => containsPane(root, paneId));
      if (!targetTab) return;
      selectTab(targetTab.id);
      focusPane(paneId);
    },
  );
  useEffect(() => subscribePaneFocusRequests(onPaneFocusRequest), []);

  function submit(intent: LayoutIntent, onApplied?: () => void) {
    if (!layout.data || disabled) return;
    edit.mutate(
      { version: layout.data.version, intent },
      {
        onSuccess: ({ obsolete }) => {
          if (obsolete) return;
          onApplied?.();
        },
      },
    );
  }

  const canSplit = !disabled && focusedNode?.type === "block";

  function reportViewers(paneId: string, viewers: readonly ControlHolder[]) {
    setPaneViewers((current) => {
      if (JSON.stringify(current[paneId] ?? []) === JSON.stringify(viewers)) return current;
      const next = { ...current };
      if (viewers.length) next[paneId] = viewers;
      else delete next[paneId];
      return next;
    });
  }
  const viewers = tab
    ? viewerNames(
        paneIds(tab.root).map((id) => paneViewers[id] ?? []),
        onThisComputer,
      )
    : [];

  // 布局里出现目录还没有的终端（别的设备刚新建的终端）时重读一次目录，窗格才能连上它。
  const unknownTerminals = [tab, wantedTab]
    .flatMap((candidate) => (candidate ? paneTerminals(candidate.root) : []))
    .filter((address) => !core.terminals.some((terminal) => terminal.address === address))
    .join(" ");
  const refreshDirectory = useEffectEvent(refreshTerminals);
  useEffect(() => {
    if (unknownTerminals) refreshDirectory();
  }, [unknownTerminals]);

  /** 打开新建终端弹窗，记下此刻的焦点。 */
  function openCreating(placement: PlacementChoice) {
    creatingOpener.current = captureFocus();
    setCreating(placement);
  }

  /** 取消新建：焦点还给打开前的元素；它已不在（例如从 ⌘K 打开）时交还焦点窗格的终端。 */
  function cancelCreating() {
    setCreating(undefined);
    const fallback = focused;
    returnFocus(creatingOpener.current, () => fallback && requestPaneFocus(fallback));
    creatingOpener.current = null;
  }

  /** 拆分焦点窗格：新窗格放一个新终端，先在弹窗里选运行什么（不再挑已有终端）。 */
  function split(direction: "right" | "down") {
    if (canSplit) openCreating(direction);
  }

  // ⌘K 里对已有终端按 ⌘↵：拆分焦点窗格，在右侧新窗格里打开它（split-pane intent），焦点跟过去。
  useProvideSplitBeside(
    windowRole === "active" && canSplit && space && tab && focused
      ? { environmentId, coreId: core.coreId }
      : undefined,
    (address) => {
      if (!space || !tab || !focused) return;
      const id = crypto.randomUUID();
      const { paneId } = layoutIds({ id });
      submit(
        {
          kind: "split-pane",
          id,
          spaceId: space.id,
          tabId: tab.id,
          paneId: focused,
          terminal: address,
          direction: "right",
        },
        () => {
          focusPane(paneId);
          expand(undefined);
          requestPaneFocus(paneId);
        },
      );
    },
  );

  /** 新终端建成：同一个 core 里直接选中它所在的标签和窗格；换了 Space 或电脑时跟着切过去。 */
  function created({
    environmentId: computer,
    coreId,
    spaceId: target,
    tabId,
    paneId,
  }: CreatedTerminal) {
    setCreating(undefined);
    creatingOpener.current = null;
    // 新窗格的终端挂上后拿到 DOM 焦点（换了 Space、core 或电脑也一样）。
    requestPaneFocus(paneId);
    if (computer !== environmentId) {
      void navigate(spaceLink(computer, coreId, target));
      return;
    }
    refreshTerminals();
    if (coreId === core.coreId) {
      if (scene && tabId && target === space?.id) selectTab(tabId);
      else select({ spaceId: target, ...(tabId && { tabId }), paneId });
      focusPane(paneId);
      expand(undefined);
    }
    if (coreId !== core.coreId || target !== space?.id)
      void navigate(spaceLink(environmentId, coreId, target));
  }

  /** 关闭窗格（保留运行，SIGO-197）：从布局移走并清掉共享标签，终端仍由 core 持有、其它客户端仍可接续。 */
  function close(paneId: string) {
    if (space && tab)
      submit({
        kind: "close-pane",
        spaceId: space.id,
        tabId: tab.id,
        paneId,
        disposition: "keep",
      });
  }

  /** 结束终端（Herdr App 的 pane.close）：先移出布局，再让环境结束程序。 */
  function endTerminal(paneId: string) {
    if (space && tab)
      submit({
        kind: "close-pane",
        spaceId: space.id,
        tabId: tab.id,
        paneId,
        disposition: "end",
      });
  }

  useShortcut("new-terminal", () => openCreating("tab"));
  useShortcut("split-right", () => split("right"));
  useShortcut("split-down", () => split("down"));
  useShortcut("close-pane", () => {
    if (focused && focusedNode?.type === "block") close(focused);
  });

  function selectTab(tabId: string) {
    if (!space) return;
    openWorkspace({
      kind: "workspace",
      environmentId,
      coreId: core.coreId,
      spaceId: space.id,
      tabId,
    });
    if (tabId === tab?.id) expand(undefined);
  }

  /** 关掉选中的标签后选它右边的（没有就左边的），和浏览器标签一致。 */
  function closeTab(tabId: string) {
    if (!space) return;
    const index = space.tabs.findIndex(({ id }) => id === tabId);
    const neighbour = space.tabs[index + 1] ?? space.tabs[index - 1];
    submit({ kind: "close-tab", spaceId: space.id, tabId, disposition: "keep" }, () => {
      if (tabId === tab?.id && neighbour) selectTab(neighbour.id);
    });
  }

  const tabBar = space && spaceName && (
    <WorkspaceTabBar
      space={{ name: spaceName, target: { environmentId, coreId: core.coreId, spaceId: space.id } }}
      tabs={space.tabs.map(({ id, name, root }, index) => ({
        id,
        name: name?.trim() || `标签 ${index + 1}`,
        status: tabStatus(root, { environmentId, coreId: core.coreId }, inbox?.entries ?? []),
      }))}
      selectedTabId={tab?.id}
      preparingTabId={preparing && request?.target === space.id ? request.tabId : undefined}
      disabled={disabled}
      onSelect={selectTab}
      onRename={({ tabId }, name) =>
        submit({ kind: "rename", spaceId: space.id, ...(tabId && { tabId }), name })
      }
      onClose={closeTab}
      onMove={(tabId, index) => submit({ kind: "move-tab", spaceId: space.id, tabId, index })}
      onNewTerminal={() => openCreating("tab")}
    />
  );
  const tools = space && (
    <>
      <ViewerPresence names={viewers} />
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

  const focusedAddress = focusedNode?.content?.terminal;
  const focusedCwd = focusedAddress
    ? core.terminals.find(({ address }) => address === focusedAddress)?.cwd
    : undefined;
  // 状态栏的「worktree · 分支」：已上报的终端用 Inbox 里的前台 cwd（跟着 cd 变），普通终端退回目录里的。
  const focusedReported = focusedAddress
    ? paneEntry(inbox?.entries ?? [], {
        environmentId,
        coreId: core.coreId,
        address: focusedAddress,
      })
    : undefined;
  const branch = space
    ? focusedBranchLabel(layout.data?.repositories?.[space.id], focusedReported?.cwd ?? focusedCwd)
    : undefined;

  // 登记焦点终端给侧栏和 ⌘K：`＋` 用它的实际 cwd 建 Space（SIGO-197）。换 Space、标签或窗格都会更新。
  const focusAddress = focusedNode?.type === "block" ? focusedNode.content?.terminal : undefined;
  const focusCwd = focusedReported?.cwd ?? focusedCwd ?? null;
  useEffect(() => {
    if (!focusAddress || windowRole === "target") return;
    publishFocusedTerminal({
      environmentId,
      coreId: core.coreId,
      address: focusAddress,
      cwd: focusCwd,
    });
    return () =>
      clearFocusedTerminal({
        environmentId,
        coreId: core.coreId,
        address: focusAddress,
      });
  }, [environmentId, core.coreId, focusAddress, focusCwd, windowRole]);

  return (
    <WorkspaceFrame
      panes={panes}
      tabs={tabBar}
      tools={tools}
      leading={leading}
      notices={notices}
      status={<WorkbenchStatusBar directory={directory} branch={branch} />}
    >
      {creating && (
        <NewTerminalDialog
          computers={dialogComputers(directory, computers)}
          current={
            space && { environmentId, coreId: core.coreId, spaceId: space.id, cwd: focusedCwd }
          }
          focused={
            space && tab && focused && focusedNode?.type === "block"
              ? {
                  environmentId,
                  coreId: core.coreId,
                  spaceId: space.id,
                  tabId: tab.id,
                  paneId: focused,
                }
              : undefined
          }
          initialPlacement={creating}
          onCreated={created}
          onClose={cancelCreating}
        />
      )}
      {core.machine && core.machine.state !== "connected" && (
        <Alert variant="destructive" data-slot="machine-disconnected">
          <AlertDescription>
            {core.machine.name} 连接中断，正在重连；恢复后自动补读最新布局。
          </AlertDescription>
        </Alert>
      )}
      {layout.isPending && (
        <p role="status" className="workspace-empty">
          正在读取布局…
        </p>
      )}
      {showsLayoutError({
        isError: layoutUnavailable,
        coreLost: coreLink.lost,
        machine: core.machine,
      }) && (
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
      {handoff?.phase === "failed" && request && !request.window && (
        <Alert>
          <AlertDescription>
            {handoff.reason}{" "}
            <Button
              type="button"
              onClick={() => {
                scene?.request(handoff.displayed ?? request.from, request.target, request.tabId);
                if (request.target !== space?.id)
                  void navigate(spaceLink(environmentId, core.coreId, request.target));
              }}
            >
              重试
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {space && !tab && <EmptySpacePanel spaceId={space.id} preparing={false} />}
      {stageTarget && wanted && !wantedTab && !wanted.tabs.length && wanted.id !== space?.id && (
        <EmptySpacePanel spaceId={wanted.id} preparing />
      )}
      {panels.map(({ space, tab, visible, retainCanvas, warm: background }) => {
        const prepare =
          stageTarget && request?.target === space.id && wantedTab?.id === tab.id
            ? request
            : undefined;
        const warm = !prepare && warmTab?.spaceId === space.id && warmTab.tabId === tab.id;
        const pointedPane =
          priority?.environmentId === environmentId &&
          priority.coreId === core.coreId &&
          priority.spaceId === space.id &&
          priority.tabId === tab.id
            ? priority.paneId
            : undefined;
        const requestedFocus =
          request?.target === space.id && request.tabId === tab.id ? targetPane : undefined;
        const previewFocus = requestedFocus ?? pointedPane;
        const panelExpanded =
          !previewFocus && expandedPane && containsPane(tab.root, expandedPane)
            ? expandedPane
            : undefined;
        const panelFocus =
          previewFocus ||
          (focusedPane && containsPane(tab.root, focusedPane) ? focusedPane : firstPane(tab.root));
        const frozen =
          releaseWarmPanes &&
          (background || (client.target.via === "relay" && !visible && !prepare));
        const owners =
          (scene || stagedPane) && sceneSizeAuthorities(tab.root, panelExpanded ?? panelFocus);
        return (
          <PreparingScene
            key={JSON.stringify([space.id, tab.id])}
            value={
              warm ||
              !!prepare ||
              (handoff?.phase === "presenting" && !handoff.presentingPrewarm && visible)
            }
          >
            <WorkspaceTabPanel
              key={`${space.id}:${tab.id}`}
              spaceId={space.id}
              tabId={tab.id}
              sizing={
                (!!prepare && sizing) ||
                (visible && (handoff?.phase === "presenting" || handoff?.phase === "published"))
              }
              layoutVersion={layout.data?.version}
              cacheAllowed={
                !!scene?.cacheEnabled &&
                retainCanvas &&
                pageVisible &&
                !coreLink.lost &&
                !layoutUnavailable
              }
              cacheKey={
                scene?.cacheEnabled
                  ? JSON.stringify([
                      scene.scope,
                      coreLink.recoveries,
                      space.id,
                      tab.id,
                      tab.root,
                      panelExpanded ?? null,
                      panelFocus,
                    ])
                  : undefined
              }
              expected={
                paneTerminals((panelExpanded && findPane(tab.root, panelExpanded)) || tab.root)
                  .length
              }
              measuring={!!scene}
              preparing={!!prepare}
              locked={
                visible && (preparing || (handoff?.phase === "failed" && !handoff.displayedReady))
              }
              visible={visible}
              warming={visible && warming}
              prewarm={
                warm && scene
                  ? {
                      scope: scene.scope,
                      expected: paneTerminals(
                        (panelExpanded && findPane(tab.root, panelExpanded)) || tab.root,
                      ).length,
                      settle: settleWarmTab,
                    }
                  : undefined
              }
              duration={background ? undefined : duration}
              frozen={frozen}
              density={paneDensity(paneIds(tab.root).length)}
              onExpire={() => forget(space.id, tab.id)}
              onHiddenCost={(bytes) => recordCanvasBytes(space.id, tab.id, bytes)}
            >
              <LayoutTree
                node={tab.root}
                expanded={visible ? expanded : prepare || warm ? panelExpanded : undefined}
                resizeDisabled={disabled}
                onResize={({ splitId, sizes }) =>
                  submit({ kind: "resize-split", spaceId: space.id, tabId: tab.id, splitId, sizes })
                }
                renderPane={(node) => {
                  const address = node.type === "block" ? node.content?.terminal : undefined;
                  const viewportKey = `sigo:viewport:${JSON.stringify([environmentId, core.coreId, tab.id, node.id, address])}`;
                  return (
                    <WorkspacePane
                      // 本机 core 断开后恢复：换 key 重新挂载，窗格重新连上终端流。
                      key={`${viewportKey}:${coreLink.recoveries}`}
                      viewportKey={viewportKey}
                      node={node}
                      reference={{ environmentId, coreId: core.coreId, address: address ?? "" }}
                      entry={core.terminals.find((item) => item.address === address)}
                      repository={layout.data?.repositories?.[space.id]}
                      inbox={inbox?.entries ?? []}
                      focused={
                        (visible && focused === node.id) ||
                        (prepare ? sceneFocus : warm ? panelFocus : undefined) === node.id
                      }
                      sizeAuthority={!owners || !address || owners.get(address) === node.id}
                      pane={{ spaceId: space.id, tabId: tab.id, paneId: node.id }}
                      expanded={visible && expanded === node.id}
                      visible={
                        ((visible && !prepare) || (!!prepare && sizing)) &&
                        pageVisible &&
                        !coreLink.lost &&
                        handoff?.phase !== "presenting"
                      }
                      retainCanvas={retainCanvas && (!frozen || warm)}
                      discardHidden={visible ? undefined : () => forget(space.id, tab.id)}
                      onFocus={() => focusPane(node.id)}
                      onToggleExpand={() => expand(expanded ? undefined : node.id)}
                      closeDisabled={disabled}
                      onClose={() => close(node.id)}
                      onEnd={() => endTerminal(node.id)}
                      refreshTerminals={refreshTerminals}
                      refreshLayout={refreshLayout}
                      onViewers={(viewers) => reportViewers(node.id, viewers)}
                    />
                  );
                }}
              />
            </WorkspaceTabPanel>
          </PreparingScene>
        );
      })}
    </WorkspaceFrame>
  );
}

function EmptySpacePanel({ spaceId, preparing }: { spaceId: string; preparing: boolean }) {
  return (
    <div
      className="workspace-tree"
      data-scene-space={spaceId}
      data-scene-tab=""
      data-preparing={preparing || undefined}
      inert={preparing}
    >
      <p className="workspace-empty">这个 Space 还没有标签。</p>
    </div>
  );
}

function WorkspaceTabPanel({
  spaceId,
  tabId,
  preparing,
  sizing,
  layoutVersion,
  expected,
  measuring,
  cacheAllowed,
  cacheKey,
  locked,
  visible,
  warming,
  prewarm,
  duration,
  frozen,
  density,
  onExpire,
  onHiddenCost,
  children,
}: {
  spaceId: string;
  tabId: string;
  preparing: boolean;
  sizing: boolean;
  layoutVersion: number | undefined;
  expected: number;
  measuring: boolean;
  cacheAllowed: boolean;
  cacheKey: string | undefined;
  locked: boolean;
  visible: boolean;
  /** 后台还在分批预热其余标签；只写在可见标签上，供验收量启动预热时间。 */
  warming: boolean;
  prewarm: { scope: string; expected: number; settle(ready: boolean): void } | undefined;
  /** 隐藏多久后回收；预热模式下不按时间回收。 */
  duration: number | undefined;
  frozen: boolean;
  density: ReturnType<typeof paneDensity>;
  onExpire: () => void;
  onHiddenCost: (bytes: number) => void;
  children: ReactNode;
}) {
  const expire = useEffectEvent(onExpire);
  const recordCost = useEffectEvent(onHiddenCost);
  const host = useRef<HTMLDivElement>(null);
  useScenePrewarm(host, cacheAllowed ? cacheKey : undefined, prewarm);
  useLayoutEffect(() => {
    if (preparing) sceneTiming(host.current, "scene-stage-committed");
  }, [preparing]);
  useLayoutEffect(() => {
    const panel = host.current;
    if (!panel) return;
    if (!cacheAllowed) discardCachedScene(panel);
    return () => discardCachedScene(panel);
  }, [cacheAllowed, cacheKey]);
  useEffect(() => {
    const element = host.current;
    if (!element || (visible && !measuring)) return;
    // 隐藏期间画布还会挂上（预热的标签）或改尺寸：按实际画布像素记开销，供后台预算使用。
    // 释放了像素的画布（宽高为 0）量不出真实开销，这时沿用上次的记录。
    const measure = () => {
      // 逐标签准备过程中的临时图层由窗口总账约束。后台账记冻结面和仍驻留的图片图层。
      const canvases = Array.from(
        element.querySelectorAll<HTMLCanvasElement>(
          frozen ? ":scope > canvas, [data-terminal-images] canvas" : "canvas",
        ),
      );
      if (canvases.some((canvas) => canvas.width === 0)) return;
      recordCost(canvases.reduce((sum, canvas) => sum + canvasPixels(canvas) * 4, 0));
    };
    measure();
    const observer = new MutationObserver(measure);
    observer.observe(element, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["width", "height", "data-backing-width", "data-backing-height"],
    });
    const timer =
      visible || preparing || duration === undefined
        ? undefined
        : setTimeout(() => expire(), duration);
    return () => {
      observer.disconnect();
      clearTimeout(timer);
    };
  }, [visible, preparing, measuring, duration, frozen]);
  return (
    <div
      ref={host}
      className="workspace-tree"
      hidden={!visible && !preparing}
      inert={!visible || locked}
      data-scene-expected={expected}
      data-scene-space={spaceId}
      data-scene-tab={tabId}
      data-scene-layout={layoutVersion}
      data-scene-key={cacheAllowed ? cacheKey : undefined}
      data-preparing={preparing || undefined}
      data-scene-prewarm={!!prewarm || undefined}
      data-scene-sizing={sizing || undefined}
      data-panes={density}
      data-warming={warming || undefined}
    >
      {children}
    </div>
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
  repository,
  inbox,
  focused,
  visible,
  sizeAuthority,
  retainCanvas,
  discardHidden,
  pane,
  expanded,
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
  entry: Core["terminals"][number] | undefined;
  /** 当前 Space 所在仓库的投影；副标题的 worktree 和后续 F5 数据从这里取。 */
  repository: RepositoryProjection | undefined;
  /** Inbox 条目：标题栏的状态图标、agent 名和等你回复条都从这里取。 */
  inbox: readonly InboxEntry[];
  focused: boolean;
  visible: boolean;
  sizeAuthority: boolean;
  /** 隐藏时是否保留画布像素（后台预算决定）。 */
  retainCanvas: boolean;
  discardHidden: (() => void) | undefined;
  pane: PanePosition;
  expanded: boolean;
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
  const [fontSize, setFontSize] = usePaneFontSize(`${viewportKey}:font`);
  const { address } = reference;
  const live = entry?.state === "live" && !!address;
  // 进程已退出（DeskStatePanes）：保留画面，底部给退出码、「重新运行」和「关闭窗格」。
  const exited = entry?.state === "finished" && !!address;
  const coreLink = useCoreLink();
  const lost = Boolean(coreLink.computer);
  const client = useComputerClient(reference.environmentId);
  const rerun = useMutation({
    mutationFn: () => rerunTerminal(client, reference),
    // 新终端由环境写进布局：重读布局后窗格换成新终端（换 key 重新挂载），目录也跟着刷新。
    onSuccess: () => {
      refreshLayout();
      refreshTerminals();
    },
  });
  const reported = address ? paneEntry(inbox, reference) : undefined;
  const attention = address ? paneAttention(inbox, reference) : undefined;
  // 已上报的终端用 Inbox 里的前台 cwd（跟着 cd 变）；普通终端退回目录里的 cwd。
  const worktree = worktreeNameAt(repository, reported?.cwd ?? entry?.cwd);
  const title = node.title || reported?.title || entry?.name || entry?.title || address || "窗格";
  const menu = {
    expanded,
    onToggleExpand,
    ...(live && { font: { size: fontSize, onChange: setFontSize } }),
    ...(node.type === "block" && {
      close: { disabled: closeDisabled, onClose },
      end: { disabled: closeDisabled, onEnd },
    }),
  };
  // 头部依次是状态图标、标题、副标题、列×行、控制胶囊、`终端 | 对话` 切换（PaneCard 画板），最右是窗格菜单。
  function frame(chrome: TerminalChrome | undefined, content: ReactNode) {
    const offline = !exited && lost && Boolean(chrome?.footer);
    return (
      <PaneContextMenu {...menu}>
        <PaneCard
          className={sizeAuthority ? "layout-pane" : "layout-pane @container/scene-mirror"}
          focused={focused}
          status={exited ? "exited" : (reported?.group ?? "idle")}
          title={title}
          meta={
            offline
              ? (coreLink.computer?.name ?? "")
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
          // 对话视图的数据层（ADR-0012）还没接上：分段切换常驻，「对话」置灰写原因，不隐藏。
          view="terminal"
          chatAvailable={false}
          chatUnavailableReason={
            reported?.agent ? CHAT_NOT_CONNECTED_REASON : "普通终端没有对话记录"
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
      sizeAuthority={sizeAuthority}
      paneFontSize={fontSize}
      reference={reference}
      title={title}
      inboxEntry={reported}
      onConnectionEnd={refreshTerminals}
      frame={frame}
      cardFocused={focused}
      visible={visible}
      retainCanvas={retainCanvas}
      discardHidden={discardHidden}
      exited={exited}
      pane={pane}
      onViewers={onViewers}
    />
  ) : (
    frame(undefined, <p role="status">{address ? `终端已不可用（${address}）` : "窗格没有内容"}</p>)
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
function paneIds(node: LayoutNode): string[] {
  if (node.type === "row" || node.type === "column") return (node.children ?? []).flatMap(paneIds);
  return [node.id];
}

/** 布局树里第一个窗格（深度优先）。 */
function firstPane(node: LayoutNode): string {
  if (node.type === "row" || node.type === "column") {
    const [child] = node.children ?? [];
    return child ? firstPane(child) : node.id;
  }
  return node.id;
}
