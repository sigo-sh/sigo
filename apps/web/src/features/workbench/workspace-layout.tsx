import { spaceName as resolveSpaceName } from "@sigo/layout/client";
import {
  layoutIds,
  nodeTerminals,
  type LayoutIntent,
  type LayoutNode,
} from "@sigo/layout/contract";
import { tabLabel, type ControlHolder, type TerminalDirectory } from "@sigo/terminals/contract";
import { HTTPError } from "ky";
import { SquareSplitHorizontal, SquareSplitVertical } from "lucide-react";
import {
  use,
  useEffect,
  useEffectEvent,
  useInsertionEffect,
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
} from "../../ui/index.ts";
import { useComputerInbox } from "../inbox/inbox-api.ts";
import { tabKey } from "./canvas-stage.ts";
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
import { containsPane, findPane, focusedDivider } from "./layout-tree.tsx";
import { dialogComputers } from "./new-terminal.ts";
import { NewTerminalDialog, type CreatedTerminal } from "./new-terminal.tsx";
import { awaitTabRedraw } from "./pane-presize.ts";
import {
  cancelPaneNavigation,
  pausePaneInput,
  requestPaneFocus,
  useProvideSplitBeside,
} from "./pane-requests.ts";
import { paneEntry } from "./pane-status.ts";
import { useShortcutHint, useShortcut } from "./shortcuts.ts";
import { paneTerminals, tabStatus } from "./tab-status.ts";
import { useCanvasStage } from "./use-canvas-stage.ts";
import { useOpenScene } from "./use-open-scene.ts";
import { awaitRemoteTab, useRemoteSpaceMounts } from "./use-remote-mounts.ts";
import { focusScene, usePresentedRequest } from "./use-scene-publication.ts";
import { useSceneState } from "./use-space-switch.ts";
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
import { useWorkspacePosition, workspacePosition } from "./workspace-position.ts";
import {
  PaneActions,
  paneIds,
  WorkspaceTabPanel,
  type PaneActionHandlers,
} from "./workspace-tab-panel.tsx";
import { WorkspaceTabBar } from "./workspace-tabs.tsx";

// 工作台的标签栏和窗格区（MainCards 画板主区，路线文档线 G）。当前 core 由侧栏选中的 Space 决定；
// 选中的标签、焦点窗格和展开的窗格是本机视图状态，放在这一层，标签栏、窗格和快捷键共用，不写进布局。

type Core = TerminalDirectory["cores"][number];
type TabSelection = { spaceId: string; tabId?: string };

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
  const stagedPane = use(WindowPane);
  const windowRole = use(WindowSceneRole);
  // 本机环境连接下「这台电脑」是另一个窗格（桌面、本机浏览器）。
  const workbench = useWorkbench();
  const desktop = workbench.host;
  const onThisComputer = workbench.localEnvironmentId !== undefined;
  const openWorkspace = useOpenScene();
  const client = useComputerClient(environmentId);
  // 全部 Space 的全部标签常挂（ADR-0028），切换就地呈现（SIGO-290），不经场景准备与发布闸门。
  const windowScene = useWindowScene();
  // 选中态 store（SIGO-290）：侧栏行、标签、Inbox 行各自订阅，点击这一帧只重渲染它们；整个工作区（全部常挂的
  // 标签与窗格）按延后的值重渲染，不挤进点击这一帧。标签栏换 Space 时要同帧换成新 Space 的标签，按当下的值。
  // 工作区不订阅选中态 store（SIGO-298）：就地呈现在点击处理函数里同步改本组件的状态（显示哪个 Space、标签、
  // 焦点窗格），常挂的标签面板按 memo 跳过，只有换进换出前台的两个标签重渲染；侧栏行、标签、Inbox 行各自订阅
  // store。`presented` 是就地呈现先于地址显示的 Space，地址跟上后与它一致。
  const [presented, setPresented] = useState<string | undefined>(() => {
    const choice = windowScene.selection.choice();
    return windowRole === "active" &&
      choice?.environmentId === environmentId &&
      choice.coreId === core.coreId
      ? choice.spaceId
      : undefined;
  });
  // 选择被撤销（完整交接发布、工作台注销）：退回按地址显示。只在撤销时改状态，不随每次选择重渲染。
  useEffect(
    () =>
      windowScene.selection.subscribe(() => {
        if (!windowScene.selection.choice()) setPresented(undefined);
      }),
    [windowScene],
  );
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
  const shownSpaceId = presented ?? spaceId;
  const space = spaces.find(({ id }) => id === shownSpaceId) ?? spaces[0];
  // 没起名时的展示名与侧栏 Spaces 一致：按检出/首终端落点自动命名，再退回 Space N。
  const spaceName = space && resolveSpaceName(space, spaces.indexOf(space), layout.data ?? {});
  const selectedTab =
    space &&
    (selection.spaceId === space.id ? selection.tabId : selection.remembered.get(space.id));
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
  const zoomBlocked = coreLink.lost || layoutUnavailable;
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
  const panes = useRef<HTMLDivElement>(null);
  // 单画布（ADR-0028，SIGO-286）：主区一块画布、布局由客户端布局引擎算。
  const [stageElement, setStageElement] = useState<HTMLDivElement | null>(null);
  const stage = useCanvasStage(stageElement);
  const pageVisible = usePageVisible();
  // 本机 core 的全部标签常挂（ADR-0028），只有选中的标签在前台。
  const panels = spaces.flatMap((item) =>
    item.tabs.map((entry) => ({
      space: item,
      tab: entry,
      visible: item.id === space?.id && entry.id === tab?.id,
    })),
  );
  // 完整交接送进本工作台的请求（首次打开、就地呈现做不到的目标）：布局读到就当场发布。
  usePresentedRequest(switchScene, switchState, spaces, !!layout.data);
  // 就地呈现（SIGO-290）：窗口交接的 open() 在处理函数里同步调到这里——写选中态、命令画布切场景，
  // React 按选中态重渲染与地址更新都跟在后面。目标不在本工作台或已删除时交回完整交接。
  const remoteMounts = client.target.via === "relay";
  useRemoteSpaceMounts(remoteMounts, environmentId, core.coreId, space);
  /** 第一屏已到、正在当帧切过去：这次不再等。 */
  const remoteReady = useRef(false);
  /** 本机终端已按新尺寸重画完（或到上限）、正在当帧切过去：这次不再等（SIGO-299）。 */
  const redrawReady = useRef(false);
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
        if (space && !windowScene.selection.choice())
          windowScene.selection.choose({
            environmentId,
            coreId: core.coreId,
            spaceId: space.id,
            tabId: tab?.id,
          });
        return { ...target, ...(nextTab && { tabId: nextTab.id }) };
      }
      // 本机电脑（SIGO-299 兜底）：目标标签里有终端的 PTY 尺寸还不是窗格尺寸（别的客户端收回过、刚挂上未及预定）
      // 时先按窗格尺寸改，主区与侧栏保留旧画面，程序重画完（≤150 ms）再当帧切过去，主区只变一次。
      const waitStage = stage;
      if (
        !remoteMounts &&
        waitStage &&
        nextTab &&
        !redrawReady.current &&
        (nextSpace.id !== space?.id || nextTab.id !== tab?.id) &&
        awaitTabRedraw(
          (signal) => waitStage.prepare(tabKey(nextSpace.id, nextTab.id), signal),
          () => {
            // 经窗口交接再开一次（这时尺寸已一致，就地呈现当帧切过去），地址随后跟上。
            redrawReady.current = true;
            try {
              openWorkspace(target, undefined, focus);
            } finally {
              redrawReady.current = false;
            }
          },
        )
      ) {
        if (space && !windowScene.selection.choice())
          windowScene.selection.choose({
            environmentId,
            coreId: core.coreId,
            spaceId: space.id,
            tabId: tab?.id,
          });
        // 地址也留在当前场景：同 Space 换标签时地址一变，标签选择就跟着地址先切过去了。切过去时再跟上。
        return space
          ? {
              kind: "workspace" as const,
              environmentId,
              coreId: core.coreId,
              spaceId: space.id,
              ...(tab && { tabId: tab.id }),
            }
          : { ...target, tabId: nextTab.id };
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
      // 工作区自己的状态在点击这一帧同步提交（SIGO-298）：标签面板 memo，只有换进换出前台的标签重渲染；
      // 焦点窗格（边框、光标）与侧栏同帧。
      setPresented(nextSpace.id);
      if (nextTab) select({ spaceId: nextSpace.id, tabId: nextTab.id });
      if (!!target.paneId || nextSpace.id !== space?.id || nextTab?.id !== tab?.id)
        setZoom(undefined);
      if (target.paneId) focusPane(target.paneId);
      presentFocus.current = { spaceId: nextSpace.id, tabId: nextTab?.id, focus };
      return { ...target, ...(nextTab && { tabId: nextTab.id }) };
    },
  );
  useLayoutEffect(() => {
    if (windowRole !== "active") return;
    return windowScene.selection.register((target, focus) => presentTarget(target, focus));
  }, [windowRole, windowScene]);
  // 地址不是经就地呈现变的（重定向、完整交接）：选择让给地址。
  const routedSpace = useRef(spaceId);
  useLayoutEffect(() => {
    if (routedSpace.current === spaceId) return;
    routedSpace.current = spaceId;
    // 撤销选择经上面的订阅把 `presented` 退回地址。
    if (presented !== undefined && presented !== spaceId && !windowScene.selection.navigating)
      windowScene.selection.clear();
  }, [spaceId, presented, windowScene]);
  // 就地呈现后焦点交给新场景的焦点窗格（与完整交接发布后一致）。
  useLayoutEffect(() => {
    const wanted = presentFocus.current;
    if (!wanted || wanted.spaceId !== space?.id || wanted.tabId !== tab?.id) return;
    presentFocus.current = undefined;
    const panel = tab ? visiblePanel(space.id, tab.id) : null;
    if (panel) focusScene(panel, wanted.focus);
  });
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
  const unknownTerminals = (tab ? paneTerminals(tab.root) : [])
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
    if (!space) return false;
    const target = space.tabs.find(({ id }) => id === tabId);
    if (!target || tabId === tab?.id) return false;
    const [paneId] = paneIds(target.root);
    if (paneId) {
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
  const adjustmentBlocked = disabled || zoomBlocked || creating || !!ending;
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
  const tabBar = space && spaceName && spaceTarget && (
    <WorkspaceTabBar
      key={spaceTarget}
      space={{
        name: spaceName,
        target: { environmentId, coreId: core.coreId, spaceId: space.id },
      }}
      tabs={namedTabs}
      selectedTabId={tab?.id}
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

  // 窗格的操作经稳定引用交给 memo 的标签面板（SIGO-298），每次提交后换上这次渲染的实现。
  const handlers: PaneActionHandlers = {
    focus(paneId) {
      if (windowRole !== "active") return;
      cancelPaneNavigation(paneId);
      focusPane(paneId);
    },
    toggleZoom,
    close,
    end: endTerminal,
    viewers: reportViewers,
    startResize(root, paneId) {
      const divider = focusedDivider(root, paneId);
      if (divider) adjustment.resize(divider);
    },
    adjust: (target, element) => adjustment.resize(target, element),
    resizeSplit: (spaceId, tabId, { splitId, sizes }) =>
      submit({ kind: "resize-split", spaceId, tabId, splitId, sizes }),
    refreshTerminals,
    refreshLayout,
  };
  const [paneActions] = useState(() => new PaneActions());
  // 插入阶段换上：先于子组件的 layout effect（窗格挂上时就可能报在场者）。
  useInsertionEffect(() => {
    paneActions.update(handlers);
  });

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
          blocked={coreLink.lost || layoutUnavailable ? "当前工作区不可用" : undefined}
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
          {!tab && <EmptySpacePanel spaceId={space.id} />}
          {panels.map(({ space: item, tab: entry, visible }) => {
            const panelFocus =
              focusedPane && containsPane(entry.root, focusedPane)
                ? focusedPane
                : firstPane(entry.root);
            const panelExpanded = visible ? expanded : undefined;
            return (
              <WorkspaceTabPanel
                key={`${item.id}:${entry.id}`}
                environmentId={environmentId}
                coreId={core.coreId}
                spaceId={item.id}
                tab={entry}
                stage={stage}
                layoutVersion={layout.data?.version}
                visible={visible}
                live={visible && pageVisible && !coreLink.lost}
                focused={visible ? focused : undefined}
                expanded={panelExpanded}
                ownerFocus={stagedPane ? (panelExpanded ?? panelFocus) : undefined}
                canZoom={visible && canZoom}
                adjustable={visible && !adjustmentBlocked}
                splitPreview={visible ? adjustment.splitPreview : undefined}
                disabled={disabled}
                terminals={core.terminals}
                repository={layout.data?.repositories?.[item.id]}
                inbox={inbox?.entries}
                recoveries={coreLink.recoveries}
                actions={paneActions}
              />
            );
          })}
        </div>
      )}
    </WorkspaceFrame>
  );
}

function EmptySpacePanel({ spaceId }: { spaceId: string }) {
  return (
    <div className="workspace-tree" data-scene-space={spaceId} data-scene-tab="">
      <p className="workspace-empty">这个 Space 还没有标签。</p>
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

/** 布局树里第一个窗格（深度优先）。 */
function firstPane(node: LayoutNode): string {
  if (node.type === "row" || node.type === "column") {
    const [child] = node.children ?? [];
    return child ? firstPane(child) : node.id;
  }
  return node.id;
}

function spaceEntryTab<Tab extends { id: string }>(
  space: { id: string; tabs: readonly Tab[] },
  remembered: ReadonlyMap<string, string>,
): Tab | undefined {
  return space.tabs.find(({ id }) => id === remembered.get(space.id)) ?? space.tabs[0];
}

function subscribeVisibility(change: () => void) {
  document.addEventListener("visibilitychange", change);
  return () => document.removeEventListener("visibilitychange", change);
}

/** 页面在前台：藏到后台的页面不算窗格可见（不接管）。 */
function usePageVisible() {
  return useSyncExternalStore(
    subscribeVisibility,
    () => !document.hidden,
    () => true,
  );
}
