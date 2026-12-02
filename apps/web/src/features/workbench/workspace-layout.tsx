import type { RepositoryProjection } from "@sigo/environment/contract";
import { spaceName as resolveSpaceName } from "@sigo/layout/client";
import {
  layoutIds,
  nodeTerminals,
  type LayoutIntent,
  type LayoutNode,
} from "@sigo/layout/contract";
import {
  tabLabel,
  type ControlHolder,
  type InboxEntry,
  type TerminalDirectory,
} from "@sigo/terminals/contract";
import { useMutation } from "@tanstack/react-query";
import { HTTPError } from "ky";
import { SquareSplitHorizontal, SquareSplitVertical } from "lucide-react";
import {
  use,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
  type ReactNode,
} from "react";
import { toast } from "sonner";

import {
  Alert,
  AlertDescription,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  PaneCard,
} from "../../ui/index.ts";
import { rerunTerminal } from "../environment/environment-api.ts";
import { useComputerInbox } from "../inbox/inbox-api.ts";
import { afterPaint } from "./after-paint.ts";
import { tabKey, type CanvasStage } from "./canvas-stage.ts";
import { useComputers } from "./computers.ts";
import { useCoreLink } from "./core-link.ts";
import { captureFocus, returnFocus } from "./focus-return.ts";
import { clearFocusedTerminal, publishFocusedTerminal } from "./focused-terminal.ts";
import {
  EndTargetChanged,
  LayoutPreviewChanged,
  useLayout,
  useLayoutPushAvailable,
} from "./layout-api.ts";
import { layoutReadable, showsLayoutError } from "./layout-status.ts";
import { containsPane, findPane, focusedDivider, LayoutTree } from "./layout-tree.tsx";
import { dialogComputers } from "./new-terminal.ts";
import { NewTerminalDialog, type CreatedTerminal } from "./new-terminal.tsx";
import { PaneAttentionBar, PaneExitBar } from "./pane-chrome.tsx";
import { PaneContextMenu, PaneMenuButton, type PaneMenuProps } from "./pane-menu.tsx";
import {
  cancelPaneNavigation,
  pausePaneInput,
  requestPaneFocus,
  useProvideSplitBeside,
} from "./pane-requests.ts";
import { agentLabel, paneAttention, paneEntry } from "./pane-status.ts";
import { retainedTabLimits, spaceEntryTab, useRetainedTabs } from "./retained-tabs.ts";
import { ScenePriority } from "./scene-hints.ts";
import { canvasPixels, sceneBackingSelector, sceneBudgetMessage } from "./scene-resources.ts";
import { sceneSizeAuthorities } from "./scene-size-authority.ts";
import { sceneTiming } from "./scene-timing.ts";
import { useShortcutHint, useShortcut } from "./shortcuts.ts";
import { paneTerminals, tabStatus } from "./tab-status.ts";
import { TerminalObserver, type TerminalChrome } from "./terminal-observer.tsx";
import { useCanvasStage, useLocalPresentation } from "./use-canvas-stage.ts";
import { useOpenScene } from "./use-open-scene.ts";
import { usePaneFontSize } from "./use-pane-font-size.ts";
import { awaitRemoteTab, useRemoteSpaceMounts } from "./use-remote-mounts.ts";
import { useScenePrewarm } from "./use-scene-prewarm.ts";
import { focusScene, usePresentedRequest, useScenePublication } from "./use-scene-publication.ts";
import { useSceneWindowPixels } from "./use-scene-window.ts";
import { PreparingScene, useSceneState } from "./use-space-switch.ts";
import { focusedBranchLabel, viewerNames } from "./viewer-presence.ts";
import {
  WindowSceneRole,
  WindowPane,
  WindowCandidate,
  useWindowScene,
  type WindowWorkspaceTarget,
} from "./window-scene.ts";
import { useComputerClient, useWorkbench } from "./workbench-context.ts";
import { ViewerPresence, WorkbenchStatusBar } from "./workbench-status.tsx";
import { useWorkspaceAdjustment } from "./workspace-adjustment.tsx";
import { visiblePanel, WorkspaceNavigation } from "./workspace-navigation-actions.tsx";
import {
  useWorkspacePosition,
  workspacePosition,
  type PanePosition,
} from "./workspace-position.ts";
import { WorkspaceTabBar } from "./workspace-tabs.tsx";
import { worktreeNameAt } from "./worktree-rows.ts";

// 工作台的标签栏和窗格区（MainCards 画板主区，路线文档线 G）。当前 core 由侧栏选中的 Space 决定；
// 选中的标签、焦点窗格和展开的窗格是本机视图状态，放在这一层，标签栏、窗格和快捷键共用，不写进布局。

type Core = TerminalDirectory["cores"][number];
type TabSelection = { spaceId: string; tabId?: string };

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
  const { host } = useWorkbench();
  return (
    <>
      <section className="workbench-tabs" aria-label="标签栏">
        {leading}
        {tabs}
        {tools}
      </section>
      <div className="workbench-panes" ref={panes} data-web={!host || undefined}>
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
  const workbench = useWorkbench();
  const desktop = workbench.host;
  const onThisComputer = workbench.localEnvironmentId !== undefined;
  const openWorkspace = useOpenScene();
  const client = useComputerClient(environmentId);
  // 本地呈现（ADR-0028）：本机终端全部常挂，切换就地呈现（SIGO-290），不经场景准备与发布闸门。
  const present = useLocalPresentation(client.target.via);
  const windowScene = useWindowScene();
  // 选中态 store（SIGO-290）：侧栏行、标签、Inbox 行各自订阅，点击这一帧只重渲染它们；整个工作区（全部常挂的
  // 标签与窗格）按延后的值重渲染，不挤进点击这一帧。标签栏换 Space 时要同帧换成新 Space 的标签，按当下的值。
  const choiceNow = useSyncExternalStore(
    windowScene.selection.subscribe,
    windowScene.selection.choice,
  );
  const [settledChoice, setSettledChoice] = useState(choiceNow);
  useEffect(() => {
    if (settledChoice === choiceNow) return;
    return afterPaint(() => setSettledChoice(choiceNow));
  }, [choiceNow, settledChoice]);
  // 撤销选择（地址接管）立即生效；新的选择等点击这一帧上屏后再交给整个工作区。
  const choice = choiceNow && settledChoice;
  const choiceHere = (value: typeof choice) =>
    present &&
    windowRole === "active" &&
    value?.environmentId === environmentId &&
    value.coreId === core.coreId
      ? value
      : undefined;
  const chosen = choiceHere(choice);
  const chosenNow = choiceHere(choiceNow);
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
  >(() => ({
    spaceId: stagedPane?.spaceId ?? "",
    ...(stagedPane?.tabId && { tabId: stagedPane.tabId }),
    remembered: new Map(),
  }));
  function select(next: TabSelection) {
    setSelection(({ remembered }) => ({
      ...next,
      remembered: next.tabId ? new Map(remembered).set(next.spaceId, next.tabId) : remembered,
    }));
  }

  const [zoom, setZoom] = useState<{ spaceId: string; tabId: string; paneId: string }>();
  const lastZoom = useRef(zoom);
  const zoomOwnsFocus = useRef(false);
  const pendingPaneFocus = useRef<
    | {
        spaceId: string;
        tabId: string;
        paneId: string;
        opener: HTMLElement | null;
        input?: true;
      }
    | undefined
  >(undefined);
  const [focusedPane, focusPane] = useState(stagedPane?.paneId);
  const [previousTarget, setPreviousTarget] = useState(stagedPane);
  if (stagedPane !== previousTarget) {
    setPreviousTarget(stagedPane);
    if (stagedPane?.tabId) {
      select({ spaceId: stagedPane.spaceId, tabId: stagedPane.tabId });
      if (stagedPane.paneId) {
        setZoom(undefined);
        focusPane(stagedPane.paneId);
      }
    }
  }
  // 在场投影（SIGO-115）：各窗格收到的「还有谁在看」，按窗格 id 记；标签栏合并选中标签里的。
  const [paneViewers, setPaneViewers] = useState<Record<string, readonly ControlHolder[]>>({});
  // 新建终端弹窗（ADR-0008）：`+`、⌘T、⌘K 打开时默认放新标签。
  const [creating, setCreating] = useState(false);
  const [ending, setEnding] = useState<{
    spaceId: string;
    tabId: string;
    paneId: string;
    address: string;
  }>();
  // 打开新建终端弹窗前的焦点；取消时还回去（弹窗没有 Trigger，Radix 自己还不了）。
  const creatingOpener = useRef<HTMLElement | null>(null);
  const submitting = useRef(false);

  const spaces = layout.data?.value?.spaces ?? [];
  // 就地呈现的选择先于地址：地址更新跟在后面。
  const shownSpaceId = chosen?.spaceId ?? spaceId;
  const space = spaces.find(({ id }) => id === shownSpaceId) ?? spaces[0];
  // 没起名时的展示名与侧栏 Spaces 一致：按检出/首终端落点自动命名，再退回 Space N。
  const spaceName = space && resolveSpaceName(space, spaces.indexOf(space), layout.data ?? {});
  const selectedTab =
    space &&
    (chosen?.spaceId === space.id && chosen.tabId
      ? chosen.tabId
      : selection.spaceId === space.id
        ? selection.tabId
        : selection.remembered.get(space.id));
  const tab = space?.tabs.find(({ id }) => id === selectedTab) ?? space?.tabs[0];
  const pushAvailable = useLayoutPushAvailable(client, core.coreId);
  // 查询传输失败时，已收到快照的活动推送仍有权更新布局；权限、协议错误继续阻止交接。
  const layoutUnavailable =
    layout.isError && !(layout.data && pushAvailable && layout.error instanceof TypeError);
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
  const layoutEditBlocked = edit.isPending
    ? "正在保存布局改动"
    : !layout.data || layoutUnavailable
      ? "当前布局不可编辑"
      : undefined;
  const disabled = layoutEditBlocked !== undefined;
  const editedIntent = edit.variables?.intent;
  const showEditError =
    edit.isError &&
    !edit.variables?.preview &&
    !(
      editedIntent?.kind === "create-terminal" &&
      editedIntent.placement.kind === "split-current-directory"
    );
  const zoomable = !!tab && paneIds(tab.root).length > 1;
  const expanded =
    zoom &&
    space?.id === zoom.spaceId &&
    tab?.id === zoom.tabId &&
    zoomable &&
    containsPane(tab.root, zoom.paneId)
      ? zoom.paneId
      : undefined;
  if (zoom && !expanded) setZoom(undefined);
  // 没点过任何窗格时，焦点落在第一个窗格。
  const focused =
    tab &&
    (expanded ??
      (focusedPane && containsPane(tab.root, focusedPane) ? focusedPane : firstPane(tab.root)));
  const focusedNode = tab && focused ? findPane(tab.root, focused) : undefined;
  useWorkspacePosition(
    environmentId,
    core.coreId,
    windowRole === "target" ? undefined : space?.id,
    tab?.id,
    focused,
    expanded,
  );
  const { scene: switchScene, state: switchState } = useSceneState();
  // 本地呈现时不经 ADR-0025 的场景交接：没有准备槽、完整回执、发布闸门与预热（SIGO-290）。
  const scene = present ? undefined : switchScene;
  const handoff = present ? undefined : switchState;
  useEffect(() => {
    if (scene && !coreLink.lost)
      scene.images.retain(new Set(core.terminals.map((terminal) => terminal.address)));
  }, [scene, core.terminals, coreLink.lost]);
  const request = handoff?.request;
  const wanted = spaces.find((s) => s.id === request?.target);
  const resolveTab = useEffectEvent((target: string) => {
    if (space?.id === target) return tab?.id;
    const next = spaces.find((item) => item.id === target);
    return next && spaceEntryTab(next, selection.remembered)?.id;
  });
  const showTab = useEffectEvent((spaceId: string, tabId: string | undefined) => {
    if (tabId) select({ spaceId, tabId });
    if (space?.id === spaceId && tabId !== tab?.id) setZoom(undefined);
  });
  useLayoutEffect(
    () =>
      switchScene?.registerTabs(
        (target) => resolveTab(target),
        (spaceId, tabId) => showTab(spaceId, tabId),
      ),
    [switchScene],
  );
  const wantedTab = request?.tabId
    ? wanted?.tabs.find((t) => t.id === request.tabId)
    : wanted?.tabs[0];
  const preparing = handoff?.phase === "preparing";
  const stageTarget = preparing;
  const switching = preparing || handoff?.phase === "published";
  function resolveEntry(id: string) {
    const target = spaces.find((item) => item.id === id);
    return (target && spaceEntryTab(target, selection.remembered)?.id) ?? "";
  }
  const zoomBlocked =
    switching || coreLink.lost || layoutUnavailable || (handoff && !handoff.displayedReady);
  const restoreLayoutFocus = useEffectEvent((previous: NonNullable<typeof zoom>) => {
    if (
      previous.spaceId !== space?.id ||
      !tab ||
      !focused ||
      (previous.tabId !== tab.id && space.tabs.some(({ id }) => id === previous.tabId)) ||
      document.activeElement !== document.body
    )
      return;
    const anchor = visiblePanel(space.id, tab.id)?.querySelector<HTMLElement>(
      `[data-layout-pane="${CSS.escape(focused)}"]`,
    );
    if (!anchor) return;
    anchor.focus({ preventScroll: true });
    if (document.activeElement === anchor && anchor.querySelector(".terminal-viewport"))
      requestPaneFocus(
        { environmentId, coreId: core.coreId, spaceId: space.id, tabId: tab.id, paneId: focused },
        false,
        { target: anchor },
      );
  });
  useLayoutEffect(() => {
    const previous = lastZoom.current;
    lastZoom.current = zoom;
    if (!zoom) {
      if (previous && zoomOwnsFocus.current && !pendingPaneFocus.current)
        restoreLayoutFocus(previous);
      zoomOwnsFocus.current = false;
      return;
    }
    function owns(element: Element | null) {
      const pane = element?.closest("[data-layout-pane]");
      const panel = pane?.closest("[data-scene-space][data-scene-tab]");
      return (
        pane?.getAttribute("data-layout-pane") === zoom?.paneId &&
        panel?.getAttribute("data-scene-space") === zoom?.spaceId &&
        panel?.getAttribute("data-scene-tab") === zoom?.tabId
      );
    }
    zoomOwnsFocus.current = owns(document.activeElement);
    function changeFocus(event: Event) {
      zoomOwnsFocus.current = event.target instanceof Element && owns(event.target);
    }
    document.addEventListener("focusin", changeFocus, true);
    document.addEventListener("pointerdown", changeFocus, true);
    return () => {
      document.removeEventListener("focusin", changeFocus, true);
      document.removeEventListener("pointerdown", changeFocus, true);
    };
  }, [zoom]);
  const windowPixels = useSceneWindowPixels(Boolean(scene));
  const panes = useRef<HTMLDivElement>(null);
  // 单画布（ADR-0028，SIGO-286）：本机回环页面走本地呈现时，主区一块画布、布局由客户端布局引擎算。
  const [stageElement, setStageElement] = useState<HTMLDivElement | null>(null);
  const stage = useCanvasStage(stageElement, present);
  const {
    panels: retainedPanels,
    resources,
    forget,
    recordCanvasBytes,
    pageVisible,
    duration,
    warming,
    warmTab,
    settleWarmTab,
  } = useRetainedTabs(
    // 本地呈现时全部标签常挂，不做有界保留：这里只留页面可见性的读数。
    present ? [] : spaces,
    present ? undefined : space,
    present ? undefined : tab,
    retainedTabLimits[client.target.via],
    present ||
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
    scene?.prewarmEnabled && !layoutUnavailable,
  );
  // 本地呈现：本机 core 的全部标签常挂（ADR-0028），只有选中的标签在前台。
  const panels = present
    ? spaces.flatMap((item) =>
        item.tabs.map((entry) => ({
          space: item,
          tab: entry,
          visible: item.id === space?.id && entry.id === tab?.id,
          retainCanvas: true,
          warm: false,
        })),
      )
    : retainedPanels;
  usePresentedRequest(present ? switchScene : undefined, switchState, spaces, !!layout.data);
  // 就地呈现（SIGO-290）：窗口交接的 open() 在处理函数里同步调到这里——写选中态、命令画布切场景，
  // React 按选中态重渲染与地址更新都跟在后面。目标不在本工作台或已删除时交回完整交接。
  const remoteMounts = present && client.target.via === "relay";
  useRemoteSpaceMounts(remoteMounts, environmentId, core.coreId, space);
  /** 第一屏已到、正在当帧切过去：这次不再等。 */
  const remoteReady = useRef(false);
  const presentFocus = useRef<
    { spaceId: string; tabId: string | undefined; focus: "output" | undefined } | undefined
  >(undefined);
  const presentTarget = useEffectEvent(
    (target: WindowWorkspaceTarget, focus: "output" | undefined) => {
      if (
        target.environmentId !== environmentId ||
        target.coreId !== core.coreId ||
        !layout.data ||
        layoutUnavailable ||
        coreLink.lost
      )
        return undefined;
      const nextSpace = spaces.find(({ id }) => id === target.spaceId);
      if (!nextSpace) return undefined;
      const nextTab = target.tabId
        ? nextSpace.tabs.find(({ id }) => id === target.tabId)
        : nextSpace.id === space?.id
          ? tab
          : spaceEntryTab(nextSpace, selection.remembered);
      if (target.tabId && !nextTab) return undefined;
      if (target.paneId && !(nextTab && containsPane(nextTab.root, target.paneId)))
        return undefined;
      // 远程电脑（SIGO-293）：目标标签里还有终端没有第一屏时，先挂上、主区保留旧画面，第一屏到了再当帧切过去。
      if (
        remoteMounts &&
        !remoteReady.current &&
        awaitRemoteTab(environmentId, core.coreId, nextTab?.root, () => {
          // 经登记的就地呈现再切一次（这时第一屏已到，当帧切过去）。
          remoteReady.current = true;
          try {
            windowScene.selection.present(target, focus);
          } finally {
            remoteReady.current = false;
          }
        })
      ) {
        // 地址先跟上，画面留在当前选择上，直到第一屏到了。
        if (space && !chosen)
          windowScene.selection.choose({
            environmentId,
            coreId: core.coreId,
            spaceId: space.id,
            tabId: tab?.id,
          });
        return { ...target, ...(nextTab && { tabId: nextTab.id }) };
      }
      // 新场景的焦点窗格（与渲染时的取法一致）：Inbox 行这一帧就按它高亮。
      const nextPane =
        nextTab &&
        (target.paneId ??
          (focusedPane && containsPane(nextTab.root, focusedPane)
            ? focusedPane
            : firstPane(nextTab.root)));
      const nextNode = nextTab && nextPane ? findPane(nextTab.root, nextPane) : undefined;
      windowScene.selection.choose({
        environmentId,
        coreId: core.coreId,
        spaceId: nextSpace.id,
        tabId: nextTab?.id,
        terminal: nextNode?.type === "block" ? nextNode.content?.terminal : undefined,
      });
      stage?.present(nextTab ? tabKey(nextSpace.id, nextTab.id) : undefined);
      // 工作区自己的状态随这一帧上屏后的重渲染一起提交，不挤进点击这一帧。
      const unzoom = !!target.paneId || nextSpace.id !== space?.id || nextTab?.id !== tab?.id;
      afterPaint(() => {
        if (nextTab) select({ spaceId: nextSpace.id, tabId: nextTab.id });
        if (unzoom) setZoom(undefined);
        if (target.paneId) focusPane(target.paneId);
      });
      presentFocus.current = { spaceId: nextSpace.id, tabId: nextTab?.id, focus };
      return { ...target, ...(nextTab && { tabId: nextTab.id }) };
    },
  );
  useLayoutEffect(() => {
    if (!present || windowRole !== "active") return;
    return windowScene.selection.register((target, focus) => presentTarget(target, focus));
  }, [present, windowRole, windowScene]);
  // 地址不是经就地呈现变的（重定向、完整交接）：选择让给地址。
  const routedSpace = useRef(spaceId);
  useLayoutEffect(() => {
    if (routedSpace.current === spaceId) return;
    routedSpace.current = spaceId;
    if (chosen && chosen.spaceId !== spaceId && !windowScene.selection.navigating)
      windowScene.selection.clear();
  }, [spaceId, chosen, windowScene]);
  // 就地呈现后焦点交给新场景的焦点窗格（与完整交接发布后一致）。
  useLayoutEffect(() => {
    const wanted = presentFocus.current;
    if (!wanted || wanted.spaceId !== space?.id || wanted.tabId !== tab?.id) return;
    presentFocus.current = undefined;
    const panel = tab ? visiblePanel(space.id, tab.id) : null;
    if (panel) focusScene(panel, wanted.focus);
  });
  const overBudget = switching && resources?.fits === false;
  useLayoutEffect(() => {
    if (!scene || !request || !scene.isCurrent(request)) return;
    if (!request.window.scene.revalidate(request.window.ticket)) return;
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
      lastPhase.current === "preparing" &&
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
  const windowTarget = request?.window.ticket.target;
  const targetPane = windowTarget?.kind === "workspace" ? windowTarget.paneId : undefined;
  const wantedExpanded =
    !targetPane && wanted?.id === space?.id && wantedTab?.id === tab?.id && wantedTab && expanded
      ? findPane(wantedTab.root, expanded)
      : undefined;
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
    sceneFocus,
    layout.data?.version,
  );

  useLayoutEffect(() => {
    if (windowRole === "active") cancelPaneNavigation(focused);
  }, [focused, windowRole]);

  function submit(
    intent: LayoutIntent,
    onApplied?: (createdPaneId?: string) => void,
    previewVersion?: number,
  ) {
    if (
      !layout.data ||
      disabled ||
      submitting.current ||
      (previewVersion !== undefined && previewVersion !== layout.data.version)
    )
      return false;
    const directSplit =
      intent.kind === "create-terminal" && intent.placement.kind === "split-current-directory";
    submitting.current = true;
    edit.mutate(
      {
        version: layout.data.version,
        intent,
        ...(previewVersion !== undefined && { preview: true }),
      },
      {
        onSuccess: ({ obsolete, createdPaneId }) => {
          if (obsolete) {
            if (directSplit) toast.error("要拆分的窗格已变化，请重试。");
            else if (previewVersion !== undefined) toast.error("布局目标已离开，请重新开始调整。");
            return;
          }
          onApplied?.(createdPaneId);
        },
        onError: (error) => {
          if (directSplit) {
            const status = error instanceof HTTPError ? error.response.status : undefined;
            toast.error(
              status === 400
                ? "这台电脑的 Sigo 版本不支持直接拆分。"
                : status === 403
                  ? "这台电脑没有让本设备新建终端。"
                  : "无法确认拆分是否成功，请检查当前布局。",
            );
            return;
          }
          if (previewVersion === undefined) return;
          if (error instanceof LayoutPreviewChanged) toast.error(error.message);
          else if (error instanceof HTTPError && error.response.status === 400)
            toast.error("布局改动无效，未保存。", { description: "请重新开始调整。" });
          else
            toast.error("无法确认布局是否已保存，请检查当前布局。", {
              description: "请重新开始调整。",
            });
        },
        onSettled: () => {
          submitting.current = false;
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

  /** 取消新建：焦点还给打开前的元素；它已不在（例如从 ⌘K 打开）时交还焦点窗格的终端。 */
  function cancelCreating() {
    setCreating(false);
    const fallback = focused;
    returnFocus(
      creatingOpener.current,
      () =>
        fallback &&
        tab &&
        space &&
        requestPaneFocus({
          environmentId,
          coreId: core.coreId,
          spaceId: space.id,
          tabId: tab.id,
          paneId: fallback,
        }),
    );
    creatingOpener.current = null;
  }

  /** 直接拆分焦点窗格，在同一目录开登录 shell。 */
  function split(direction: "right" | "down"): void | false {
    if (!canSplit || !space || !tab || !focused) return false;
    const opener = captureFocus();
    const id = crypto.randomUUID();
    return submit(
      {
        kind: "create-terminal",
        id,
        placement: {
          kind: "split-current-directory",
          spaceId: space.id,
          tabId: tab.id,
          paneId: focused,
          direction,
          terminal: focusedNode?.content?.terminal ?? null,
        },
        run: { kind: "shell" },
        worktree: null,
      },
      (createdPaneId) => {
        const paneId = createdPaneId ?? layoutIds({ id }).paneId;
        const current = workspacePosition();
        const active = captureFocus();
        if (
          (active && active !== opener) ||
          current?.environmentId !== environmentId ||
          current.coreId !== core.coreId ||
          current.spaceId !== space.id ||
          current.tabId !== tab.id ||
          current.paneId !== focused
        )
          return;
        pendingPaneFocus.current = {
          spaceId: space.id,
          tabId: tab.id,
          paneId,
          opener,
          input: true,
        };
        focusPane(paneId);
        setZoom(undefined);
      },
    );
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
          setZoom(undefined);
          requestPaneFocus({
            environmentId,
            coreId: core.coreId,
            spaceId: space.id,
            tabId: tab.id,
            paneId,
          });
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
    setCreating(false);
    creatingOpener.current = null;
    if (computer === environmentId) refreshTerminals();
    openWorkspace({
      kind: "workspace",
      environmentId: computer,
      coreId,
      spaceId: target,
      ...(tabId && { tabId }),
      paneId,
    });
  }

  /** 关闭窗格（保留运行，SIGO-197）：从布局移走并清掉共享标签，终端仍由 core 持有、其它客户端仍可接续。 */
  function close(paneId: string) {
    if (!space || !tab || findPane(tab.root, paneId)?.type !== "block") return false;
    return submit({
      kind: "close-pane",
      spaceId: space.id,
      tabId: tab.id,
      paneId,
      disposition: "keep",
    });
  }

  /** 结束终端（Herdr App 的 pane.close）：先移出布局，再让环境结束程序。 */
  function endTerminal(paneId: string) {
    const node = tab && findPane(tab.root, paneId);
    const address = node?.type === "block" ? node.content?.terminal : undefined;
    if (!disabled && space && tab && address)
      setEnding({ spaceId: space.id, tabId: tab.id, paneId, address });
  }

  const endingNode = ending && tab && findPane(tab.root, ending.paneId);
  const canConfirmEnd =
    !disabled &&
    !!ending &&
    space?.id === ending.spaceId &&
    tab?.id === ending.tabId &&
    endingNode?.type === "block" &&
    endingNode.content?.terminal === ending.address;
  function confirmEnd() {
    if (!ending || !canConfirmEnd) return;
    if (
      submit({
        kind: "close-pane",
        spaceId: ending.spaceId,
        tabId: ending.tabId,
        paneId: ending.paneId,
        disposition: "end",
      }) !== false
    )
      setEnding(undefined);
  }

  const splitRightHint = useShortcutHint("split-right", desktop);
  const splitDownHint = useShortcutHint("split-down", desktop);
  const spaceTarget = space && JSON.stringify([environmentId, core.coreId, space.id]);
  const paneTarget = tab && JSON.stringify([spaceTarget, tab.id, focused]);
  const createBlocked = space ? layoutEditBlocked : "没有当前 Space";
  function openNewTab() {
    if (createBlocked || submitting.current) return false;
    creatingOpener.current = captureFocus();
    setCreating(true);
  }
  useShortcut("new-terminal", openNewTab, {
    available: !createBlocked,
    ...(spaceTarget && { target: spaceTarget }),
    ...(spaceName && { targetLabel: spaceName }),
    ...(createBlocked && { unavailableReason: createBlocked }),
  });
  const splitTarget = { available: canSplit, ...(paneTarget && { target: paneTarget }) };
  const canZoom = !zoomBlocked && zoomable;
  function toggleZoom(paneId: string) {
    if (!canZoom || !space || !tab || !containsPane(tab.root, paneId)) return false;
    if (expanded) {
      setZoom(undefined);
      return;
    }
    const active = document.activeElement;
    const source = active?.closest(".terminal-viewport");
    if (
      source &&
      source.closest("[data-layout-pane]")?.getAttribute("data-layout-pane") !== paneId
    ) {
      const resume = pausePaneInput(source);
      requestAnimationFrame(resume);
    }
    focusPane(paneId);
    setZoom({ spaceId: space.id, tabId: tab.id, paneId });
  }
  useShortcut("toggle-pane-zoom", () => (focused ? toggleZoom(focused) : false), {
    available: canZoom && !!focusedNode,
    ...(paneTarget && { target: paneTarget }),
  });
  useShortcut("split-right", () => split("right"), splitTarget);
  useShortcut("split-down", () => split("down"), splitTarget);
  useShortcut(
    "close-pane",
    () => {
      return focused ? close(focused) : false;
    },
    {
      available: !disabled && !!space && !!tab && !!focused && focusedNode?.type === "block",
      ...(paneTarget && { target: paneTarget }),
    },
  );
  const endAddress = focusedNode?.type === "block" ? focusedNode.content?.terminal : undefined;
  const endUnavailable = endAddress ? layoutEditBlocked : "当前窗格没有终端";
  useShortcut("end-terminal", () => (focused ? endTerminal(focused) : false), {
    available: !endUnavailable,
    ...(paneTarget && endAddress && { target: JSON.stringify([paneTarget, endAddress]) }),
    ...(endUnavailable && { unavailableReason: endUnavailable }),
  });

  function selectTab(tabId: string, focus?: "output", inSpace = space, current = tab?.id) {
    if (!inSpace) return;
    if (tabId !== current) cancelPaneNavigation();
    openWorkspace(
      {
        kind: "workspace",
        environmentId,
        coreId: core.coreId,
        spaceId: inSpace.id,
        tabId,
      },
      undefined,
      focus,
    );
    if (inSpace === space && tabId === tab?.id) setZoom(undefined);
  }

  function navigateTab(tabId: string) {
    if (scene && space && scene.inputMode(space.id, tab?.id) !== "open") return false;
    if (!space) return false;
    const target = space.tabs.find(({ id }) => id === tabId);
    if (!target || tabId === tab?.id) return false;
    const [paneId] = paneIds(target.root);
    if (!scene && paneId) {
      pendingPaneFocus.current = { spaceId: space.id, tabId, paneId, opener: captureFocus() };
      focusPane(paneId);
    }
    selectTab(tabId, "output");
  }

  useLayoutEffect(() => {
    const request = pendingPaneFocus.current;
    if (!request) return;
    pendingPaneFocus.current = undefined;
    if (request.spaceId !== space?.id || request.tabId !== tab?.id || request.paneId !== focused)
      return;
    const active = captureFocus();
    if (active && active !== request.opener) return;
    // 画面未到时先聚焦窗格容器，迟到的画面只在容器仍持有焦点时接续。
    const anchor = visiblePanel(request.spaceId, request.tabId)?.querySelector<HTMLElement>(
      `[data-layout-pane="${CSS.escape(request.paneId)}"]`,
    );
    anchor?.focus({ preventScroll: true });
    if (anchor && document.activeElement === anchor)
      requestPaneFocus(
        {
          environmentId,
          coreId: core.coreId,
          spaceId: request.spaceId,
          tabId: request.tabId,
          paneId: request.paneId,
        },
        request.input,
        { target: anchor },
      );
  }, [environmentId, core.coreId, space?.id, tab?.id, focused]);

  /** 关掉选中的标签后选它右边的（没有就左边的），和浏览器标签一致。 */
  function closeTab(tabId: string, inSpace = space, current = tab?.id) {
    if (!inSpace) return;
    const index = inSpace.tabs.findIndex(({ id }) => id === tabId);
    const neighbour = inSpace.tabs[index + 1] ?? inSpace.tabs[index - 1];
    submit({ kind: "close-tab", spaceId: inSpace.id, tabId, disposition: "keep" }, () => {
      if (tabId === current && neighbour) selectTab(neighbour.id, undefined, inSpace, current);
    });
  }

  // 标签名与 herdr-app 一致：起过名用名字，否则跟随主窗格的 agent 标题或程序名（tabLabel）。
  const tabsOf = (item: (typeof spaces)[number] | undefined, zoomedTab: string | undefined) =>
    (item?.tabs ?? []).map(({ id, name, root }) => ({
      id,
      name: tabLabel({ name, panes: nodeTerminals(root) }, core.terminals, id === zoomedTab),
      storedName: name ?? "",
      status: tabStatus(root, { environmentId, coreId: core.coreId }, inbox?.entries ?? []),
    }));
  const namedTabs = tabsOf(space, expanded ? tab?.id : undefined);
  const adjustmentBlocked = disabled || !!zoomBlocked || creating || !!ending;
  const adjustment = useWorkspaceAdjustment({
    spaceId: space?.id,
    tab,
    focused,
    version: layout.data?.version,
    blocked: adjustmentBlocked,
    submit: (intent, version) =>
      (intent.kind === "move-tab"
        ? moveTab(intent.tabId, intent.index, version)
        : submit(intent, undefined, version)) !== false,
  });
  function moveTab(tabId: string, index: number, previewVersion?: number) {
    if (!space || !tab) return false;
    if (
      submit({ kind: "move-tab", spaceId: space.id, tabId, index }, undefined, previewVersion) ===
      false
    )
      return false;
    // 首次打开时可能只是隐式选中首标签；重排前固定原来的选择。
    select({ spaceId: space.id, tabId: tab.id });
  }
  const moveBlocked = adjustmentBlocked || !tab || namedTabs.length < 2;
  const divider = tab && focused && !expanded ? focusedDivider(tab.root, focused) : undefined;
  useShortcut("move-tab", () => (tab && adjustment.move(tab.id, namedTabs) ? undefined : false), {
    available: !moveBlocked,
    target: JSON.stringify([spaceTarget, tab?.id, layout.data?.version]),
    ...(moveBlocked && { unavailableReason: "当前布局没有可移动的标签" }),
  });
  useShortcut("resize-split", () => (divider && adjustment.resize(divider) ? undefined : false), {
    available: !adjustmentBlocked && !!divider,
    target: JSON.stringify([paneTarget, divider, layout.data?.version]),
    ...((adjustmentBlocked || !divider) && { unavailableReason: "当前窗格没有可调整的分隔线" }),
  });
  // 就地切到别的 Space 时，标签栏在点击这一帧就换成新 Space 的（工作区其余部分随后跟上）。
  const barSpace =
    chosenNow && chosenNow.spaceId !== space?.id
      ? spaces.find(({ id }) => id === chosenNow.spaceId)
      : undefined;
  const barTabId =
    barSpace &&
    (chosenNow?.tabId ?? spaceEntryTab(barSpace, selection.remembered)?.id ?? barSpace.tabs[0]?.id);
  const tabBar = barSpace ? (
    <WorkspaceTabBar
      key={JSON.stringify([environmentId, core.coreId, barSpace.id])}
      space={{
        name: resolveSpaceName(barSpace, spaces.indexOf(barSpace), layout.data ?? {}),
        target: { environmentId, coreId: core.coreId, spaceId: barSpace.id },
      }}
      tabs={tabsOf(barSpace, undefined)}
      selectedTabId={barTabId}
      preparingTabId={undefined}
      disabled={disabled}
      movePreview={undefined}
      moveDisabled
      onSelect={(tabId) => selectTab(tabId, undefined, barSpace, barTabId)}
      onRename={({ tabId }, name) =>
        submit(
          { kind: "rename", spaceId: barSpace.id, ...(tabId && { tabId }), name },
          undefined,
          tabId ? layout.data?.version : undefined,
        )
      }
      layoutVersion={layout.data?.version}
      onClose={(tabId) => closeTab(tabId, barSpace, barTabId)}
      onMove={() => undefined}
      onStartMove={() => undefined}
      onNewTerminal={openNewTab}
    />
  ) : (
    space &&
    spaceName &&
    spaceTarget && (
      <WorkspaceTabBar
        key={spaceTarget}
        space={{
          name: spaceName,
          target: { environmentId, coreId: core.coreId, spaceId: space.id },
        }}
        tabs={namedTabs}
        selectedTabId={tab?.id}
        preparingTabId={preparing && request?.target === space.id ? request.tabId : undefined}
        disabled={disabled}
        movePreview={adjustment.movePreview}
        moveDisabled={adjustmentBlocked || namedTabs.length < 2}
        onSelect={selectTab}
        onRename={({ tabId }, name) =>
          submit(
            { kind: "rename", spaceId: space.id, ...(tabId && { tabId }), name },
            undefined,
            tabId ? layout.data?.version : undefined,
          )
        }
        layoutVersion={layout.data?.version}
        onClose={closeTab}
        onMove={moveTab}
        onStartMove={(tabId) => adjustment.move(tabId, namedTabs)}
        onNewTerminal={openNewTab}
      />
    )
  );
  const tools = space && (
    <>
      <ViewerPresence names={viewers} />
      <SplitButton
        label="向右拆分"
        hint={splitRightHint}
        icon={<SquareSplitHorizontal aria-hidden="true" />}
        disabled={!canSplit}
        onClick={() => split("right")}
      />
      <SplitButton
        label="向下拆分"
        hint={splitDownHint}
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

  // 绘制前登记已显示窗格的焦点，让 Inbox 和 Space 在同一帧更新。
  const focusAddress = focusedNode?.type === "block" ? focusedNode.content?.terminal : undefined;
  const focusCwd = focusedReported?.cwd ?? focusedCwd ?? null;
  useLayoutEffect(() => {
    if (!focusAddress || windowRole === "target") return;
    publishFocusedTerminal({
      environmentId,
      coreId: core.coreId,
      address: focusAddress,
      cwd: focusCwd,
    });
    // 焦点终端已登记：Inbox 改跟它，撤掉就地呈现时带的提示。
    windowScene.selection.settleFocus();
    return () =>
      clearFocusedTerminal({
        environmentId,
        coreId: core.coreId,
        address: focusAddress,
      });
  }, [environmentId, core.coreId, focusAddress, focusCwd, windowRole, windowScene]);

  return (
    <WorkspaceFrame
      panes={panes}
      tabs={tabBar}
      tools={tools}
      leading={leading}
      notices={notices}
      status={<WorkbenchStatusBar directory={directory} branch={branch} />}
    >
      {adjustment.dialog}
      {space && tab && spaceTarget && focused && (
        <WorkspaceNavigation
          spaceId={space.id}
          tabId={tab.id}
          tabs={namedTabs}
          root={tab.root}
          expanded={expanded}
          focused={focused}
          target={spaceTarget}
          blocked={
            switching
              ? "正在切换工作区"
              : coreLink.lost || layoutUnavailable || (handoff && !handoff.displayedReady)
                ? "当前工作区不可用"
                : undefined
          }
          selectTab={navigateTab}
          focusPane={({ paneId, element, input, resumeSource }) => {
            focusPane(paneId);
            if (element.querySelector(".terminal-viewport"))
              requestPaneFocus(
                { environmentId, coreId: core.coreId, spaceId: space.id, tabId: tab.id, paneId },
                input,
                { target: element, resumeSource },
              );
            else resumeSource?.();
          }}
        />
      )}
      <Dialog
        open={!!ending}
        onOpenChange={(open) => {
          if (!open) setEnding(undefined);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>结束终端？</DialogTitle>
            <DialogDescription>终端将停止运行，其他查看者也将断开连接。</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setEnding(undefined)}>
              取消
            </Button>
            <Button variant="destructive" disabled={!canConfirmEnd} onClick={confirmEnd}>
              结束终端
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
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
          initialPlacement="tab"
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
      {showEditError && (
        <Alert variant="destructive">
          <AlertDescription>
            <span>
              {edit.error instanceof EndTargetChanged
                ? "布局已变化，请重新选择终端并确认结束。"
                : "布局改动没有确认，请核对布局和终端状态。"}
            </span>
            {editedIntent &&
              editedIntent.kind !== "close-pane" &&
              editedIntent.kind !== "close-tab" && (
                <Button
                  type="button"
                  variant="secondary"
                  size="small"
                  disabled={disabled}
                  onClick={() => submit(editedIntent)}
                >
                  重试
                </Button>
              )}
          </AlertDescription>
        </Alert>
      )}
      {!!edit.data?.releaseFailures?.length && (
        <Alert variant="destructive">
          <AlertDescription>
            布局已更新，但以下终端的收尾未确认，请核对状态：
            {edit.data.releaseFailures.map(({ address, operation, reason }) => (
              <span key={`${operation}:${address}`}>
                {" "}
                {address}（
                {reason === "still_in_layout"
                  ? "仍在布局中，未结束"
                  : operation === "end"
                    ? "未确认是否结束"
                    : "未确认是否清除共享标签"}
                ）
              </span>
            ))}
          </AlertDescription>
        </Alert>
      )}
      {edit.data?.obsolete && <p role="status">布局已在别的设备上改动，请重新选择窗格或标签。</p>}
      {layout.data && !space && <p className="workspace-empty">这台电脑上还没有 Space。</p>}
      {space && (
        <div
          ref={setStageElement}
          className="workspace-stage"
          data-canvas-stage={stage ? stage.surface.thread : undefined}
        >
          {!tab && <EmptySpacePanel spaceId={space.id} preparing={false} />}
          {stageTarget &&
            wanted &&
            !wantedTab &&
            !wanted.tabs.length &&
            wanted.id !== space?.id && <EmptySpacePanel spaceId={wanted.id} preparing />}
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
              !previewFocus &&
              zoom?.spaceId === space.id &&
              zoom.tabId === tab.id &&
              containsPane(tab.root, zoom.paneId)
                ? zoom.paneId
                : undefined;
            const panelFocus =
              previewFocus ||
              (focusedPane && containsPane(tab.root, focusedPane)
                ? focusedPane
                : firstPane(tab.root));
            const owners =
              (scene || stagedPane) && sceneSizeAuthorities(tab.root, panelExpanded ?? panelFocus);
            return (
              <PreparingScene key={JSON.stringify([space.id, tab.id])} value={warm || !!prepare}>
                <WorkspaceTabPanel
                  key={`${space.id}:${tab.id}`}
                  spaceId={space.id}
                  tabId={tab.id}
                  stage={stage}
                  root={tab.root}
                  expanded={visible ? expanded : prepare || warm ? panelExpanded : undefined}
                  sizing={visible && handoff?.phase === "published"}
                  layoutVersion={layout.data?.version}
                  expected={
                    paneTerminals((panelExpanded && findPane(tab.root, panelExpanded)) || tab.root)
                      .length
                  }
                  measuring={!!scene}
                  costed={!present}
                  preparing={!!prepare}
                  locked={
                    visible &&
                    (preparing || (handoff?.phase === "failed" && !handoff.displayedReady))
                  }
                  visible={visible}
                  warming={visible && warming}
                  prewarm={
                    warm && scene
                      ? {
                          expected: paneTerminals(
                            (panelExpanded && findPane(tab.root, panelExpanded)) || tab.root,
                          ).length,
                          settle: settleWarmTab,
                        }
                      : undefined
                  }
                  duration={background ? undefined : duration}
                  density={paneDensity(paneIds(tab.root).length)}
                  onExpire={() => forget(space.id, tab.id)}
                  onHiddenCost={(bytes) => recordCanvasBytes(space.id, tab.id, bytes)}
                >
                  <LayoutTree
                    node={tab.root}
                    engine={stage && { stage, tab: tabKey(space.id, tab.id) }}
                    expanded={visible ? expanded : prepare || warm ? panelExpanded : undefined}
                    resizeDisabled={disabled}
                    preview={visible ? adjustment.splitPreview : undefined}
                    onAdjust={(target, element) =>
                      visible && !adjustmentBlocked && adjustment.resize(target, element)
                    }
                    onResize={({ splitId, sizes }) =>
                      submit({
                        kind: "resize-split",
                        spaceId: space.id,
                        tabId: tab.id,
                        splitId,
                        sizes,
                      })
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
                          zoomDisabled={!visible || !canZoom}
                          resize={
                            visible && !expanded
                              ? {
                                  disabled: adjustmentBlocked || !focusedDivider(tab.root, node.id),
                                  onStart: () => {
                                    const divider = focusedDivider(tab.root, node.id);
                                    if (divider) adjustment.resize(divider);
                                  },
                                }
                              : undefined
                          }
                          visible={visible && !prepare && pageVisible && !coreLink.lost}
                          retainCanvas={retainCanvas && (!background || warm)}
                          discardHidden={
                            visible || present ? undefined : () => forget(space.id, tab.id)
                          }
                          onFocus={() => {
                            if (windowRole !== "active") return;
                            cancelPaneNavigation(node.id);
                            focusPane(node.id);
                          }}
                          onToggleExpand={() => toggleZoom(node.id)}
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
        </div>
      )}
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
  stage,
  root,
  expanded,
  preparing,
  sizing,
  layoutVersion,
  expected,
  measuring,
  costed,
  locked,
  visible,
  warming,
  prewarm,
  duration,
  density,
  onExpire,
  onHiddenCost,
  children,
}: {
  spaceId: string;
  tabId: string;
  /** 单画布舞台（SIGO-286）：有时这棵树的卡片位置由布局引擎给。 */
  stage: CanvasStage | undefined;
  root: LayoutNode;
  expanded: string | undefined;
  preparing: boolean;
  sizing: boolean;
  layoutVersion: number | undefined;
  expected: number;
  measuring: boolean;
  /** 隐藏时按画布像素记开销、到时回收（有界保留）；本地呈现常挂时不记。 */
  costed: boolean;
  locked: boolean;
  visible: boolean;
  /** 后台还在分批预热其余标签；只写在可见标签上，供验收量启动预热时间。 */
  warming: boolean;
  prewarm: { expected: number; settle(ready: boolean): void } | undefined;
  /** 隐藏多久后回收；预热模式下不按时间回收。 */
  duration: number | undefined;
  density: ReturnType<typeof paneDensity>;
  onExpire: () => void;
  onHiddenCost: (bytes: number) => void;
  children: ReactNode;
}) {
  const expire = useEffectEvent(onExpire);
  const recordCost = useEffectEvent(onHiddenCost);
  const host = useRef<HTMLDivElement>(null);
  useScenePrewarm(host, prewarm);
  // 单画布：标签树、放大窗格与可见性交给布局引擎，在 React 提交 DOM 的同一个任务里重排卡片与画布。
  const key = tabKey(spaceId, tabId);
  useLayoutEffect(() => {
    const element = host.current;
    if (!stage || !element) return;
    stage.setTab(key, { root, expanded, presented: visible && !preparing, element });
  });
  useLayoutEffect(() => {
    if (!stage) return;
    return () => stage.removeTab(key);
  }, [stage, key]);
  useLayoutEffect(() => {
    if (preparing) sceneTiming(host.current, "scene-stage-committed");
  }, [preparing]);
  useEffect(() => {
    const element = host.current;
    if (!element || !costed || (visible && !measuring)) return;
    // 隐藏期间画布还会挂上（预热的标签）或改尺寸：按实际画布像素记开销，供后台预算使用。
    // 释放了像素的画布（宽高为 0）量不出真实开销，这时沿用上次的记录。
    const measure = () => {
      const canvases = Array.from(element.querySelectorAll<HTMLElement>(sceneBackingSelector));
      if (canvases.some((canvas) => canvas instanceof HTMLCanvasElement && canvas.width === 0))
        return;
      recordCost(canvases.reduce((sum, canvas) => sum + canvasPixels(canvas) * 4, 0));
    };
    measure();
    const observer = new MutationObserver(measure);
    observer.observe(element, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: [
        "width",
        "height",
        "data-backing-width",
        "data-backing-height",
        "data-grid-cover-pixels",
      ],
    });
    const timer =
      visible || preparing || duration === undefined
        ? undefined
        : setTimeout(() => expire(), duration);
    return () => {
      observer.disconnect();
      clearTimeout(timer);
    };
  }, [visible, preparing, measuring, costed, duration]);
  return (
    <div
      ref={host}
      className="workspace-tree"
      hidden={!visible && !preparing}
      inert={!visible || locked}
      aria-hidden={!visible || undefined}
      data-scene-expected={expected}
      data-scene-space={spaceId}
      data-scene-tab={tabId}
      data-scene-layout={layoutVersion}
      data-preparing={preparing || undefined}
      data-scene-prewarm={!!prewarm || undefined}
      data-scene-sizing={sizing || undefined}
      data-panes={density}
      data-warming={warming || undefined}
      data-engine-layout={stage ? "" : undefined}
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
  const font = usePaneFontSize(`${viewportKey}:font`, live && visible && focused && sizeAuthority);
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
        reason: reported?.agent ? CHAT_NOT_CONNECTED_REASON : "普通终端没有对话记录",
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
      paneFontSize={font.size}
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
