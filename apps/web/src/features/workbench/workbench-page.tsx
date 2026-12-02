import type { ControlHolder, TerminalDirectory } from "@sigo/terminals/contract";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Outlet, useMatch } from "@tanstack/react-router";
import {
  use,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import {
  Alert,
  AlertDescription,
  Button,
  buttonVariants,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  cn,
  Skeleton,
} from "../../ui/index.ts";
import { DesktopCoreLost, DesktopCoreLostFooter } from "../desktop/desktop-core-lost.tsx";
import { DesktopWelcome } from "../desktop/desktop-welcome.tsx";
import { reconnectTerminalHost, useTerminalHostStatus } from "../desktop/terminal-host.ts";
import { useCompanionPresence } from "../desktop/use-companion-restarts.ts";
import { useDesktopEnvironments } from "../desktop/use-desktop.ts";
import { ApprovalRequests, WaitingForApproval } from "../devices/approval-views.tsx";
import { useDeviceNoticeCount } from "../devices/desktop-devices.tsx";
import { NewDeviceNotices } from "../devices/device-views.tsx";
import { useDeviceActions, useNewDevices } from "../devices/use-devices.ts";
import { browserDeviceLabel } from "../environment/device-label.ts";
import { computerClient, environmentKey } from "../environment/environment-api.ts";
import { remoteRefusal, type RemoteRefusal } from "../environment/remote-access.ts";
import { retryScreenPort } from "../environment/screen-channel.ts";
import {
  environmentQuery,
  useEnvironmentActions,
  useEnvironmentQuery,
} from "../environment/use-environment.ts";
import { useOnboarding } from "../environment/use-local-environment.ts";
import { StandaloneNewTerminal } from "../terminals/standalone-new-terminal.tsx";
import { TERMINAL_ROUTE, terminalFromParams } from "../terminals/terminal-links.ts";
import { TerminalView, TerminalPageHostContext } from "../terminals/terminal-page.tsx";
import { computerSpaces } from "./computer-spaces.ts";
import {
  RemoteCoreLostBanner,
  TerminalHostStatusBanner,
  TransportLostBanner,
} from "./connection-banners.tsx";
import { resolveConnectionScopes } from "./connection-scopes.ts";
import { CoreLinkContext, useComputerLoss, useCoreReconnect } from "./core-link.ts";
import { DeskShell } from "./desk-shell.tsx";
import { clearFocusedTerminal, publishFocusedTerminal } from "./focused-terminal.ts";
import { layoutQuery } from "./layout-api.ts";
import { layoutReadable } from "./layout-status.ts";
import { PausedSceneObservation, ScenePriority, SceneHintsContext } from "./scene-hints.ts";
import { useShortcut } from "./shortcuts.ts";
import {
  defaultSpaceSelection,
  resolveSpaceSelection,
  type SpaceSelection,
} from "./space-selection.ts";
import { focusScene } from "./use-scene-publication.ts";
import { useWorkbenchSwitch, useScopedSwitch, SpaceSwitchContext } from "./use-space-switch.ts";
import { useWindowPrewarm } from "./use-window-prewarm.ts";
import { useWindowPublication } from "./use-window-publication.ts";
import { viewerNames } from "./viewer-presence.ts";
import {
  useWindowScene,
  sceneLocation,
  WindowCandidate,
  WindowPane,
  WindowSceneRole,
  type WindowSceneRequest,
  type WindowSceneTarget,
} from "./window-scene.ts";
import {
  SidebarExpandButton,
  ToolbarPaletteButton,
  useSidebarCollapsed,
} from "./workbench-chrome.tsx";
import { WorkbenchContext, useWorkbench } from "./workbench-context.ts";
import type { WorkbenchSearch } from "./workbench-links.ts";
import { WorkbenchSidebar } from "./workbench-sidebar.tsx";
import { ViewerPresence, WorkbenchStatusBar } from "./workbench-status.tsx";
import { Workspace } from "./workspace-layout.tsx";
import { useDisplayedPosition, workspacePosition } from "./workspace-position.ts";

const REFUSALS: Record<RemoteRefusal, string> = {
  not_in_account: "账号里没有这台电脑，或它已从账号解除。回到「我的电脑」看看。",
  grant_rejected: "这台电脑没有接受本次连接凭据，请重试。",
  device_revoked:
    "这个浏览器已在电脑上被撤销访问。是误操作的话，在电脑上运行 sigo devices restore 解除撤销后重新连接。",
  approval_denied: "电脑上拒绝了这个浏览器的访问请求。不是你本人操作时，检查账号是否被盗用。",
};

/**
 * 地址里选的空间按目录和所选 core 的布局解析（resolveSpaceSelection），侧栏和主区用同一份结果。
 * 指向已不存在的 core 或空间时按没选处理，并把 search 里的无效值换掉（replace，不留历史记录）。
 */
function useSelectedSpace(
  requested: SpaceSelection | undefined,
  directory: TerminalDirectory | undefined,
  computerOnline: boolean,
) {
  const { client } = useWorkbench();
  const core = requested && directory?.cores.find((core) => core.coreId === requested.coreId);
  const coreId = core ? core.coreId : "";
  // 与侧栏 Spaces 段同一个布局查询（同一份缓存）；重读期间不下结论，新建的空间写回缓存前不会被当成无效。
  // 电脑离线或机器断线时不轮询，恢复后 core/status 变化会重新启用（SIGO-195 review A5）。
  const layout = useQuery(
    layoutQuery(
      coreId ? client : undefined,
      coreId,
      computerOnline && layoutReadable("online", core?.machine),
    ),
  );
  const settled = layout.isSuccess && !layout.isFetching;
  const spaceIds = settled ? (layout.data.value?.spaces ?? []).map(({ id }) => id) : undefined;
  return {
    ...resolveSpaceSelection(requested, directory, spaceIds),
    layoutKnown: settled || layout.isError,
  };
}

/**
 * 工作台外框：侧栏、键位和侧栏收起状态。换电脑（Inbox、⌘K、⌘J、前进后退）时外框不重新挂载，
 * 侧栏的段落折叠、Inbox 焦点和各电脑的 Inbox 流都保留；只有主区按电脑换 key（各电脑的连接状态互不串）。
 * 环境查询按环境身份缓存，外框读到的目录与主区是同一份。
 */
interface WorkbenchPageProps {
  search: WorkbenchSearch;
  initial: WindowSceneTarget | undefined;
}

function WorkbenchFrame({ search, initial }: WorkbenchPageProps) {
  const { host, client, local, localEnvironmentId, environmentId } = useWorkbench();
  const desktop = host;
  const environment = useEnvironmentQuery("terminals");
  const { collapsed: sidebarCollapsed, toggle: toggleSidebar } = useSidebarCollapsed();
  useShortcut("toggle-sidebar", toggleSidebar, { sidebarCollapsed });
  const windowScene = useWindowScene();
  const state = useSyncExternalStore(windowScene.subscribe, windowScene.snapshot);
  const request = state.request;
  const displayed = state.displayed;
  const current = useCurrentTerminal(displayed);
  const workbench = useWorkbench();
  const opening = state.phase === "opening" ? request?.target : undefined;
  // 读不到电脑时环境查询保留上次的数据（失联、本机 core 断开），所以「读到过目录」与主区显示的目录一致。
  const data = environment.data;
  const directory = data?.kind === "directory" ? data.directory : undefined;
  const companionPresence = useCompanionPresence();
  const frameScopes = resolveConnectionScopes({
    local,
    desktop,
    companionServing: companionPresence.serving,
    transportScope: environment.transportScope,
    coreUnavailable: environment.coreUnavailable,
    directory,
  });
  const directoryOffline =
    frameScopes.transportLost || frameScopes.localCoreLost || frameScopes.remoteCoreLost;
  const requestedSpace =
    !current.page && search.space && search.core
      ? { coreId: search.core, spaceId: search.space }
      : undefined;
  const resolved = useSelectedSpace(requestedSpace, directory, !directoryOffline);
  // 地址里没选 Space 时的默认项只算一次：侧栏高亮和主区显示同一个归组后的 Space（SIGO-195 review A7）。
  const defaultLayouts = useQueries({
    queries: (directory?.cores ?? []).map((core) =>
      layoutQuery(client, core.coreId, !directoryOffline && layoutReadable("online", core.machine)),
    ),
  });
  const defaultSpace = defaultSpaceSelection(
    computerSpaces(
      directory?.cores ?? [],
      defaultLayouts.map(({ data: layout }) => layout),
    ),
    directory?.cores[0]?.coreId,
  );
  // 地址晚于场景提交时，槽身份仍沿用已经显示的目标。
  const committed = state.phase === "idle" ? undefined : displayed;
  const shownEnvironmentId = committed ? sceneLocation(committed).environmentId : environmentId;
  const shownClient = computerClient(workbench, shownEnvironmentId);
  const selectedSpace =
    committed?.kind === "workspace" ? committed : (resolved.space ?? defaultSpace);
  // 新窗口没有可保留的画面。直达目标通过同一观察槽准备；失效地址及授权页交给各自的路由状态。
  const entered = useRef(false);
  const cache = useQueryClient();
  const initialCore =
    initial && directory?.cores.find((core) => core.coreId === sceneLocation(initial).coreId);
  const initialWorkspace =
    initial?.kind === "workspace" &&
    requestedSpace?.spaceId === initial.spaceId &&
    requestedSpace.coreId === initial.coreId;
  const initialLive =
    initial?.kind === "terminal"
      ? initialCore?.terminals.some(
          (terminal) =>
            terminal.address === initial.reference.address && terminal.state !== "finished",
        )
      : initialWorkspace && initialCore && resolved.layoutKnown && !resolved.invalid;
  const initialPending = Boolean(
    initial &&
    !displayed &&
    (state.phase === "opening" ||
      state.phase === "failed" ||
      (state.phase === "idle" &&
        (environment.isPending ||
          initialLive ||
          (initialWorkspace && initialCore && !resolved.layoutKnown && !resolved.invalid)))),
  );
  useLayoutEffect(() => {
    if (!initial || !initialLive || entered.current || state.phase !== "idle" || displayed) return;
    // 修饰键打开的新标签可能留在后台。等合成器可以给出首帧时才开始计算准备期限。
    function start() {
      if (!initial || document.hidden || entered.current) return;
      entered.current = true;
      const target = initial;
      void windowScene.open({
        resolve(signal, retry) {
          if (!retry) return target;
          return retryScreenPort(client).then(async () => {
            await cache.fetchQuery(environmentQuery(client, host, "terminals"));
            signal.throwIfAborted();
            return target;
          });
        },
        navigate: async () => {},
      });
    }
    start();
    document.addEventListener("visibilitychange", start);
    return () => document.removeEventListener("visibilitychange", start);
  }, [initial, initialLive, displayed, state.phase, windowScene, client, cache, host]);
  const activeSlot = state.slot % 2;
  const activeScope =
    !current.page && selectedSpace
      ? JSON.stringify([environmentKey(shownClient.target), selectedSpace.coreId])
      : undefined;
  const {
    hints,
    candidate: priority,
    explicit,
    quiet,
    enabled,
  } = useWindowPrewarm(selectedSpace?.coreId);
  const idleTarget =
    !initialPending &&
    state.phase === "idle" &&
    priority &&
    (current.page ||
      priority.environmentId !== shownEnvironmentId ||
      priority.coreId !== selectedSpace?.coreId)
      ? priority
      : undefined;
  // 源槽在目标校尺期间继续保留；空闲时也能作为最近一次返回的准备槽。
  const retained =
    state.phase === "published" || (state.phase === "idle" && enabled) ? state.recent : undefined;
  const candidateTarget =
    opening ?? (explicit && idleTarget ? idleTarget : (retained ?? idleTarget));
  const candidateLocation = candidateTarget && sceneLocation(candidateTarget);
  const candidateClient =
    candidateLocation && computerClient(workbench, candidateLocation.environmentId);
  const candidateScope =
    candidateTarget?.kind === "workspace" && candidateClient
      ? JSON.stringify([environmentKey(candidateClient.target), candidateTarget.coreId])
      : undefined;
  const candidateSpace =
    candidateTarget?.kind === "workspace" ? candidateTarget.spaceId : undefined;
  const first = useScopedSwitch(
    activeSlot === 0 ? activeScope : candidateScope,
    activeSlot === 0 ? selectedSpace?.spaceId : candidateSpace,
  );
  const second = useScopedSwitch(
    activeSlot === 1 ? activeScope : candidateScope,
    activeSlot === 1 ? selectedSpace?.spaceId : candidateSpace,
  );
  const activeScene = activeSlot === 0 ? first : second;
  const nextScene = activeSlot === 0 ? second : first;
  const position = useDisplayedPosition(opening?.kind === "workspace" && !!opening.paneId);
  const sameCore =
    !initialPending &&
    opening?.kind === "workspace" &&
    activeScene &&
    activeScope === candidateScope;
  const currentTab =
    sameCore &&
    opening?.kind === "workspace" &&
    opening.paneId &&
    position?.spaceId === opening.spaceId &&
    position.tabId === opening.tabId;
  // 已展开单个窗格时，原面板必须继续显示。另一个槽在完整分屏几何下观察目标。
  const currentPanel = currentTab && !position?.expanded;
  const sameWorkspace = sameCore && !currentTab;
  const pending = sameWorkspace || currentPanel ? undefined : candidateTarget;
  const coreIndex =
    directory?.cores.findIndex((core) => core.coreId === selectedSpace?.coreId) ?? -1;
  useWorkbenchSwitch({
    scene: activeScene,
    environmentId,
    selected: selectedSpace?.spaceId,
    requested: requestedSpace?.spaceId,
    invalid: resolved.invalid && state.phase === "idle",
    spaces: defaultLayouts[coreIndex]?.data?.value?.spaces,
  });
  // 已挂载的工作区在收到窗口意图的同一任务内开始准备，省去一次仅用来转交请求的 React 提交。
  const openInWorkspace = useEffectEvent(() => {
    const state = windowScene.snapshot();
    const ticket = state.request;
    const target = ticket?.target;
    const local = activeScene?.snapshot();
    if (local?.phase === "preparing" && local.request?.window.ticket !== ticket)
      activeScene?.reset(local.displayed);
    if (
      !activeScene ||
      initialPending ||
      current.page ||
      state.phase !== "opening" ||
      !ticket ||
      target?.kind !== "workspace" ||
      target.environmentId !== shownEnvironmentId ||
      target.coreId !== selectedSpace?.coreId ||
      activeScene.snapshot().request?.window.ticket === ticket
    )
      return;
    const position = workspacePosition();
    if (target.paneId && position?.spaceId === target.spaceId && position.tabId === target.tabId)
      return;
    activeScene.openWindow(windowScene, ticket, target);
  });
  useLayoutEffect(() => {
    openInWorkspace();
    return windowScene.subscribe(() => openInWorkspace());
  }, [activeScene, windowScene]);
  const isTrusted = data?.kind === "directory" || data?.kind === "devices";
  // 受信设备（经中继）在工作台各页都能看到「新设备已连接」；本机主人与桌面不经设备证明，不读这一项。
  const newDevices = useNewDevices(isTrusted && client.target.via === "relay");
  // 本机主人（桌面、本机浏览器）的新设备与批准请求在设置页「账号与设备」处理，账号入口上带待处理数。
  const deviceNotices = useDeviceNoticeCount();
  // 底栏入口与角标：经中继打开的电脑数受信设备看到的通知，其余数本机的；有本机环境连接才能添加手机。
  const webNoticeCount = newDevices.data
    ? newDevices.data.approvals.length + newDevices.data.devices.length
    : 0;
  // Main 画板：受信后工作台左侧是 Inbox 与 Spaces 侧栏（目录页和终端页都有）。
  // 桌面连不上本机 core（或读不到主区那台电脑）时也保留侧栏和底栏，账号、设置和别的电脑才有入口。
  const sidebar = (directory || desktop) && (
    <WorkbenchSidebar
      directory={directory}
      directoryError={directoryOffline}
      current={current.reference}
      sidebarCollapsed={sidebarCollapsed}
      selectedSpace={
        !current.page && selectedSpace
          ? { ...selectedSpace, environmentId: shownEnvironmentId }
          : undefined
      }
      chrome={{
        noticeCount: client.target.via === "relay" ? webNoticeCount : deviceNotices,
        addPhone: localEnvironmentId !== undefined,
      }}
      onCollapse={toggleSidebar}
    />
  );
  // 侧栏收起后，展开按钮放在标签栏最左侧。
  const leading = sidebarCollapsed ? (
    <>
      <SidebarExpandButton onExpand={toggleSidebar} />
      <ToolbarPaletteButton />
    </>
  ) : null;
  // 有没有侧栏都渲染同一个外层元素，主区在树里的位置不变，侧栏出现时不重新挂载。
  const shell = (
    <DeskShell sidebar={sidebar} sidebarCollapsed={sidebarCollapsed} dimMain={frameScopes.dimMain}>
      {[...(initialPending ? [] : [undefined]), ...(pending ? [pending] : [])].map((target) => {
        const id = target ? sceneLocation(target).environmentId : shownEnvironmentId;
        const client = computerClient(workbench, id);
        return (
          <WorkbenchContext
            key={JSON.stringify([
              environmentKey(client.target),
              target ? 1 - activeSlot : activeSlot,
            ])}
            value={{
              ...workbench,
              environmentId: id,
              local: client.target.via === "local",
              client,
            }}
          >
            <SpaceSwitchContext value={target ? nextScene : activeScene}>
              <ComputerSlot
                target={target ?? displayed}
                speculative={!!target && !opening && state.phase === "idle"}
                quiet={quiet}
                request={
                  (
                    target
                      ? target === opening
                      : currentPanel ||
                        (state.phase === "published" && state.publication !== "retained")
                  )
                    ? request
                    : undefined
                }
                role={
                  target
                    ? "target"
                    : windowScene.blocksInput() && !sameWorkspace
                      ? "source"
                      : "active"
                }
                sidebar={Boolean(sidebar)}
                selectedSpace={
                  target
                    ? target.kind === "workspace"
                      ? {
                          coreId: target.coreId,
                          spaceId: target.spaceId,
                        }
                      : undefined
                    : selectedSpace
                }
                leading={leading}
              />
            </SpaceSwitchContext>
          </WorkbenchContext>
        );
      })}
      {initialPending && state.phase !== "failed" && (
        <div
          role="status"
          className="relative z-2 grid place-items-center bg-surface-ground text-body text-fg-muted"
          style={{ gridArea: "tabs-start / panes-start / status-end / panes-end" }}
        >
          正在打开…
        </div>
      )}
      {!initialPending && state.phase === "opening" && (
        <div
          className="fixed right-3 bottom-1 z-10 bg-surface-ground px-2 text-label text-fg"
          role="status"
        >
          正在打开…
        </div>
      )}
      {state.phase === "failed" && request && (
        <div
          className="fixed right-3 bottom-1 z-10 bg-surface-ground px-2 text-label text-fg"
          role="alert"
        >
          {state.error}{" "}
          <Button type="button" size="small" onClick={() => void windowScene.open(request.intent)}>
            重试
          </Button>
        </div>
      )}
    </DeskShell>
  );
  return (
    <SceneHintsContext value={hints}>
      <ScenePriority value={opening?.kind === "workspace" ? opening : priority}>
        <SpaceSwitchContext value={local ? activeScene : undefined}>{shell}</SpaceSwitchContext>
      </ScenePriority>
    </SceneHintsContext>
  );
}

/** 当前打开的终端（嵌套的终端路由）；不在终端页时 page 为 false。 */
function useCurrentTerminal(target?: WindowSceneTarget) {
  const terminalMatch = useMatch({ from: TERMINAL_ROUTE, shouldThrow: false });
  if (target)
    return {
      page: target.kind === "terminal",
      reference: target.kind === "terminal" ? target.reference : undefined,
    };
  return {
    page: terminalMatch !== undefined,
    reference: terminalMatch ? terminalFromParams(terminalMatch.params) : undefined,
  };
}

/** 两个环境的主区占用同一组网格轨道。仅目标整组绘制完成才交接可见性。 */
function ComputerSlot({
  speculative,
  quiet,
  target,
  request,
  role,
  sidebar,
  selectedSpace,
  leading,
}: {
  target: WindowSceneTarget | undefined;
  speculative: boolean;
  quiet: boolean;
  request: WindowSceneRequest | undefined;
  role: "source" | "target" | "active";
  sidebar: boolean;
  selectedSpace: SpaceSelection | undefined;
  leading: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const scene = useWindowScene();
  const environment = useEnvironmentQuery("terminals");
  const { client } = useWorkbench();
  const trusted = environment.data?.kind === "directory" || environment.data?.kind === "devices";
  const newDevices = useNewDevices(trusted && client.target.via === "relay");
  const refused = Boolean(environment.data && !trusted);
  const directory = environment.data?.kind === "directory" ? environment.data.directory : undefined;
  const missingCore =
    !!request?.target &&
    !!directory &&
    !directory.cores.some((core) => core.coreId === sceneLocation(request.target!).coreId);
  useLayoutEffect(() => {
    if (!request || !scene.revalidate(request)) return;
    if (refused || (environment.isError && !environment.isFetching))
      scene.fail(request, refused ? "已失去目标电脑的访问权限。" : "连不上目标电脑，请重试。");
    else if (missingCore && !environment.isFetching)
      scene.fail(request, "目标 core 已离线，请重试。");
  }, [request, refused, missingCore, environment.isError, environment.isFetching, scene]);
  const paused = useWindowPublication(
    root,
    scene,
    request,
    !!directory && !refused && !missingCore,
    speculative ? target : undefined,
    quiet,
  );
  const lastRole = useRef(role);
  useLayoutEffect(() => {
    if (lastRole.current !== "active" && role === "active" && root.current)
      focusScene(root.current, request?.intent.focus);
    lastRole.current = role;
  }, [request?.intent.focus, role]);
  return (
    <PausedSceneObservation value={speculative && (paused || !quiet)}>
      <WindowSceneRole value={role}>
        <div
          ref={root}
          className="window-scene-slot"
          data-scene-role={role}
          data-scene-handoff={!!request || undefined}
          data-scene-speculative={speculative || undefined}
          inert={role === "target"}
          aria-hidden={role === "target" || undefined}
        >
          <WindowCandidate value={request}>
            <WindowPane value={target?.kind === "workspace" ? target : undefined}>
              <ComputerMain
                environment={environment}
                sidebar={sidebar}
                selectedSpace={selectedSpace}
                newDevices={newDevices}
                leading={leading}
                target={target}
              />
            </WindowPane>
          </WindowCandidate>
        </div>
      </WindowSceneRole>
    </PausedSceneObservation>
  );
}

/** 一台电脑的主区：连接、授权、失联与重连状态都属于这台电脑，换电脑时随 key 重新挂载。 */
function ComputerMain({
  environment,
  sidebar: hasSidebar,
  target,
  selectedSpace,
  newDevices,
  leading,
}: {
  environment: ReturnType<typeof useEnvironmentQuery>;
  target: WindowSceneTarget | undefined;
  /** 外框是否画了侧栏：有侧栏时主区按 Main 画板分成标签栏、窗格区和状态栏。 */
  sidebar: boolean;
  selectedSpace: { coreId: string; spaceId: string } | undefined;
  newDevices: ReturnType<typeof useNewDevices>;
  /** 标签栏最左侧（侧栏收起时的展开按钮）。 */
  leading: ReactNode;
}) {
  const { host, environmentId, local, localEnvironmentId, client } = useWorkbench();
  const desktop = host;
  const { authorize, logout } = useEnvironmentActions("terminals");
  const { confirm, revoke, approve, deny } = useDeviceActions();
  // 工作台内导航（Inbox、⌘J、侧栏 Space）经 router 改地址，不整页重载：选中的空间在 search 里，
  // 单个终端是嵌套的终端路由（`/terminals/$coreId/$terminalId`），由下面的 Outlet 渲染。
  const { page: terminalPage, reference: current } = useCurrentTerminal(target);
  // 单个终端页的在场投影（SIGO-115）：标签栏右侧写「iPhone 正在查看」。
  const [pageViewers, setPageViewers] = useState<readonly ControlHolder[]>([]);
  // 终端断线时保留已打开的视图，访问会话恢复期间画面留在当前页面。
  // 桌面连不上本机 core 时也保留上次读到的目录：工作台调暗留在原处，横幅压在上面（DeskStateCoreLost）。
  // Web 读不到远端电脑但之前读到过目录：工作台留在原处，窗格保留最后一帧并调暗，底部写失联多久（DeskStatePanes）。
  // 桌面主区看账号下另一台电脑（SIGO-112）时同样处理：那台电脑失联不是本机 core 断开。
  const companionPresence = useCompanionPresence();
  const terminalHostStatus = useTerminalHostStatus();
  const existingDirectory =
    environment.data?.kind === "directory" ? environment.data.directory : undefined;
  const scopes = resolveConnectionScopes({
    local,
    desktop,
    companionServing: companionPresence.serving,
    transportScope: environment.transportScope,
    coreUnavailable: environment.coreUnavailable,
    directory: existingDirectory,
  });
  const remoteComputer = !local;
  const computer = useComputerLoss(
    remoteComputer &&
      (scopes.transport === "relay_disconnected" || scopes.remoteCoreLost) &&
      environment.data?.kind === "directory",
    environment.disconnectedAt || environment.errorUpdatedAt,
  );
  const localCore = local;
  const desktopComputer = desktop && !local;
  const result =
    !environment.isError || terminalPage || localCore || computer.lost || scopes.remoteCoreLost
      ? environment.data
      : undefined;
  const coreLost = scopes.localCoreLost;
  const remoteCoreLost = scopes.remoteCoreLost;
  const anyCoreLost = coreLost || remoteCoreLost;
  const lastFrameAtRef = useRef<number | null>(null);
  const [lostFrameAt, setLostFrameAt] = useState<number | null>(null);
  const directorySyncedAt =
    result?.kind === "directory" ? (result.directory.coreStatus?.lastSyncedAt ?? null) : null;
  useEffect(() => {
    if (anyCoreLost) {
      setLostFrameAt(
        lastFrameAtRef.current ?? directorySyncedAt ?? (environment.dataUpdatedAt || null),
      );
    } else {
      setLostFrameAt(null);
    }
  }, [anyCoreLost, directorySyncedAt, environment.dataUpdatedAt]);
  function reportFrame(at: number) {
    lastFrameAtRef.current = at;
  }
  // 桌面看另一台电脑时，失联条写账号「我的电脑」里的名字（与侧栏组头一致），不写那台电脑报的主机名。
  const listed = useDesktopEnvironments(desktopComputer).data?.environments;
  const listedName = listed?.find(({ id }) => id === environmentId)?.name;
  const activeCoreStatus = result?.kind === "directory" ? result.directory.coreStatus : undefined;
  const reconnect = useCoreReconnect({
    lost: anyCoreLost,
    coreStatus: activeCoreStatus,
    fallbackAttempt: environment.retryAttempt,
    fallbackNextRetryAt: environment.nextRetryAt,
    onRetry: environment.refetch,
  });
  // 桌面原生 TerminalHost 直连窗格在 Companion 重启期间保持存活，不拆掉重建（由 companionRestarts 唤醒控制流重连）；
  // 本机浏览器走 Companion 内嵌 Host，重启后递增 recoveries 重新附着。
  const recoveries =
    reconnect.snapshot.recoveries +
    computer.recoveries +
    (localCore && !desktop ? companionPresence.restarts : 0);
  const localHostStatus = desktop && localCore ? terminalHostStatus : undefined;
  const isTrusted = result?.kind === "directory" || result?.kind === "devices";
  const refusal = authorize.isError ? remoteRefusal(authorize.error) : undefined;

  // 单个终端页也算焦点终端（SIGO-197）：从 Inbox 或 ⌘K 打开后按「＋」仍沿用它的实际 cwd。
  const pageTerminal =
    result?.kind === "directory" && current
      ? result.directory.cores
          .find(({ coreId }) => coreId === current.coreId)
          ?.terminals.find(({ address }) => address === current.address)
      : undefined;
  const pageEnvironment = current?.environmentId;
  const pageCore = current?.coreId;
  const pageAddress = current?.address;
  const pageCwd = pageTerminal?.cwd ?? null;
  const role = use(WindowSceneRole);
  useLayoutEffect(() => {
    if (role === "target" || !terminalPage || !pageEnvironment || !pageCore || !pageAddress) return;
    publishFocusedTerminal({
      environmentId: pageEnvironment,
      coreId: pageCore,
      address: pageAddress,
      cwd: pageCwd,
    });
    return () =>
      clearFocusedTerminal({
        environmentId: pageEnvironment,
        coreId: pageCore,
        address: pageAddress,
      });
  }, [role, terminalPage, pageEnvironment, pageCore, pageAddress, pageCwd]);
  let errorText = "";
  if (authorize.isError) errorText = refusal ? REFUSALS[refusal] : "连接失败，确认电脑在线后重试。";
  if (logout.isError) errorText = "退出没有成功，请重试。";

  const workspacePage = result?.kind === "directory" && !terminalPage;
  const content = (
    <main className={hasSidebar ? "workbench" : undefined}>
      {environment.isPending && (
        <div role="status" className="flex items-center gap-3">
          <Skeleton className="h-4 w-48" />
          <span className="sr-only">{local ? "正在查找本机 core…" : "正在核对这个浏览器…"}</span>
        </div>
      )}
      {errorText && (
        <Alert variant="destructive">
          <AlertDescription>{errorText}</AlertDescription>
        </Alert>
      )}
      {!localCore && environment.isError && !result && (
        <Card asChild>
          <section aria-labelledby="unavailable-heading">
            <CardHeader>
              <CardTitle>
                <h1 id="unavailable-heading">连不上这台电脑</h1>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <Alert variant="destructive">
                <AlertDescription>
                  确认电脑上的 Companion 和 core 正在运行，然后重试。
                </AlertDescription>
              </Alert>
              <Button
                type="button"
                variant="primary"
                disabled={environment.isFetching}
                onClick={() => void environment.refetch()}
              >
                重试
              </Button>
            </CardContent>
          </section>
        </Card>
      )}
      {result?.kind === "approval" && (
        <WaitingForApproval
          environmentName={result.environmentName}
          deviceName={(client.connection?.label() ?? browserDeviceLabel()).name}
          waiting={result.waiting}
          now={environment.dataUpdatedAt}
          cancelling={logout.isPending}
          onCancel={() => logout.mutate()}
        />
      )}
      {isTrusted && newDevices.data && (
        <ApprovalRequests
          requests={newDevices.data.approvals}
          now={newDevices.dataUpdatedAt}
          pending={approve.isPending || deny.isPending}
          failed={approve.isError || deny.isError}
          onApprove={(deviceId) => approve.mutate(deviceId)}
          onDeny={(deviceId) => deny.mutate(deviceId)}
        />
      )}
      {isTrusted && newDevices.data && (
        <NewDeviceNotices
          devices={newDevices.data.devices}
          pending={confirm.isPending || revoke.isPending}
          failed={confirm.isError || revoke.isError}
          onConfirm={(deviceId) => confirm.mutate(deviceId)}
          onRevoke={(deviceId) => revoke.mutate(deviceId)}
        />
      )}
      {result?.kind === "directory" && terminalPage && (
        <TerminalPageHostContext
          value={{
            directory: result.directory,
            recoveries,
            refreshTerminals: environment.refetch,
            onConnectionEnd: environment.probe,
            onViewers: setPageViewers,
          }}
        >
          {current ? (
            <TerminalView key={JSON.stringify(current)} reference={current} />
          ) : (
            <Outlet />
          )}
        </TerminalPageHostContext>
      )}
      {!desktop && (result?.kind === "disconnected" || result?.kind === "refused") && (
        <Card asChild>
          <section aria-labelledby="remote-heading">
            <CardHeader>
              <CardTitle>
                <h1 id="remote-heading">
                  {result.kind === "disconnected"
                    ? "已退出这台电脑"
                    : result.reason === "approval_denied"
                      ? "已拒绝"
                      : "无法打开这台电脑"}
                </h1>
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col items-start gap-3">
              {result.kind === "refused" && (
                <Alert variant="destructive">
                  <AlertDescription>{REFUSALS[result.reason]}</AlertDescription>
                </Alert>
              )}
              <Button
                type="button"
                variant="primary"
                disabled={authorize.isPending}
                onClick={() => authorize.mutate()}
              >
                重新连接
              </Button>
              {/* 浏览器上没有侧栏可回：给回「我的电脑」的入口。 */}
              <Link
                to="/"
                className={cn(buttonVariants({ variant: "secondary" }), "text-fg! no-underline")}
              >
                回到我的电脑
              </Link>
            </CardContent>
          </section>
        </Card>
      )}
      {result?.kind === "local_unauthorized" && (
        <Card asChild>
          <section aria-labelledby="local-owner-heading">
            <CardHeader>
              <CardTitle>
                <h1 id="local-owner-heading">需要重新打开本机工作台</h1>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <Alert>
                <AlertDescription>
                  这个页面的本机凭据已失效（Companion 重启过，或地址里的一次性 token
                  已用过）。在这台电脑上运行 sigo open，用新地址打开。
                </AlertDescription>
              </Alert>
            </CardContent>
          </section>
        </Card>
      )}
    </main>
  );

  const computerDisplayName =
    listedName || (result?.kind === "directory" ? result.directory.name : "") || "这台电脑";
  // 横幅按四范围精准区分：环境传输中断（Companion/中继）vs 本机 core 失联 vs 远端电脑宿主 core 失联。
  const notices = (
    <>
      {scopes.transportLost &&
        (scopes.transport === "companion_unavailable" ||
          scopes.transport === "relay_disconnected") &&
        (localCore || result) && (
          <TransportLostBanner
            transport={scopes.transport}
            desktop={desktop}
            computerName={computerDisplayName}
            retries={environment.retryAttempt}
            nextRetryAt={environment.nextRetryAt}
            retrying={environment.isFetching}
            onRetry={() => void environment.refetch()}
          />
        )}
      {localHostStatus && localHostStatus.state !== "ready" && !coreLost && (
        <TerminalHostStatusBanner
          state={localHostStatus.state}
          attempt={localHostStatus.attempt}
          nextRetryAt={localHostStatus.nextRetryAt}
          reason={localHostStatus.reason}
          onRetry={reconnectTerminalHost}
        />
      )}
      {coreLost && (
        <DesktopCoreLost
          reconnect={reconnect.snapshot}
          retrying={environment.isFetching}
          hasFrame={Boolean(result)}
          lastFrameAt={lostFrameAt}
          onRetry={reconnect.retryNow}
        />
      )}
      {remoteCoreLost && result && (
        <RemoteCoreLostBanner
          computerName={computerDisplayName}
          coreStatus={activeCoreStatus}
          reconnect={reconnect.snapshot}
          lastFrameAt={lostFrameAt}
          retrying={environment.isFetching}
          onRetry={reconnect.retryNow}
        />
      )}
      {content}
      {coreLost && <DesktopCoreLostFooter />}
    </>
  );
  // Main 画板四块：侧栏 ｜ 标签栏 / 窗格区 / 状态栏。各块内容归线 F（侧栏）和线 G（标签栏、窗格区、状态栏）。
  // 目录页的标签栏和窗格区由 Workspace 给出（选中的标签、焦点窗格在那一层）；终端页只有一个终端。
  if (!hasSidebar) return content;
  return (
    <CoreLinkContext
      value={{
        lost: scopes.pausesPanes,
        recoveries,
        ...(desktop && localCore && { companionRestarts: companionPresence.restarts }),
        ...(localHostStatus && { hostStatus: localHostStatus.state }),
        reportFrame,
        probeEnvironment: environment.probe,
        computer:
          computer.lost && result?.kind === "directory"
            ? {
                name: computerDisplayName,
                since: computer.since,
                retrying: environment.isFetching,
                retry: () => void environment.refetch(),
                scope: remoteCoreLost ? "local_core" : "client_transport",
                state: remoteCoreLost
                  ? (activeCoreStatus?.state ?? "unreachable")
                  : scopes.transport,
                ...(remoteCoreLost && {
                  message: `${computerDisplayName} 上的 core 失联 · 这是失联前的画面`,
                }),
              }
            : undefined,
      }}
    >
      {workspacePage ? (
        <Workspace
          directory={result.directory}
          selectedSpace={selectedSpace}
          refreshTerminals={environment.refetch}
          leading={leading}
          notices={notices}
        />
      ) : (
        <>
          <section className="workbench-tabs" aria-label="标签栏">
            {leading}
            <div className="workbench-tabs-fill" />
            {current && (
              <ViewerPresence
                names={viewerNames([pageViewers], localEnvironmentId !== undefined)}
              />
            )}
          </section>
          <div className="workbench-panes">{notices}</div>
          <WorkbenchStatusBar
            directory={result?.kind === "directory" ? result.directory : undefined}
          />
          {/* 终端页没有窗格区：⌘T 与 ⌘K「新建终端」由这里打开新建终端弹窗。 */}
          {result?.kind === "directory" && current && (
            <StandaloneNewTerminal directory={result.directory} reference={current} />
          )}
        </>
      )}
    </CoreLinkContext>
  );
}

/**
 * 本机入口（桌面、本机浏览器）：首次启动先走引导（DeskCoreMissing），走完后直接进工作台。
 * 完成标记在本机环境里，两边共用；读不到引导状态时不拦着。
 */
function LocalEntry(props: WorkbenchPageProps) {
  const onboarding = useOnboarding();
  if (onboarding.isPending) return <div role="status">正在打开…</div>;
  if (onboarding.data?.pending) return <DesktopWelcome />;
  return <WorkbenchFrame {...props} />;
}

/**
 * `/computers/$environmentId` 的页面：本机工作台（桌面、本机浏览器，先过首次引导）或经中继打开的电脑。
 * 工作台身份由外层的 WorkbenchContext 给出；设置是叠在工作台上的弹窗（地址里的 `settings`）。
 */
export function WorkbenchPage(props: WorkbenchPageProps) {
  const { localEnvironmentId } = useWorkbench();
  if (localEnvironmentId !== undefined) return <LocalEntry {...props} />;
  return <WorkbenchFrame {...props} />;
}
