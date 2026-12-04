import type { ControlHolder, TerminalDirectory } from "@sigo/terminals/contract";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Outlet, useMatch, useRouter } from "@tanstack/react-router";
import {
  use,
  useEffect,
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
import { useCompanionPresence } from "../desktop/use-companion-restarts.ts";
import { useDesktopEnvironments } from "../desktop/use-desktop.ts";
import { ApprovalRequests, WaitingForApproval } from "../devices/approval-views.tsx";
import { useDeviceNoticeCount } from "../devices/desktop-devices.tsx";
import { NewDeviceNotices } from "../devices/device-views.tsx";
import { useDeviceActions, useNewDevices } from "../devices/use-devices.ts";
import { browserDeviceLabel } from "../environment/device-label.ts";
import { computerClient, environmentKey } from "../environment/environment-api.ts";
import { remoteRefusal, type RemoteRefusal } from "../environment/remote-access.ts";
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
import { RemoteCoreLostBanner, TransportLostBanner } from "./connection-banners.tsx";
import { resolveConnectionScopes } from "./connection-scopes.ts";
import { CoreLinkContext, useComputerLoss, useCoreReconnect } from "./core-link.ts";
import { DeskShell } from "./desk-shell.tsx";
import { clearFocusedTerminal, publishFocusedTerminal } from "./focused-terminal.ts";
import { layoutQuery } from "./layout-api.ts";
import { layoutReadable } from "./layout-status.ts";
import { useShortcut } from "./shortcuts.ts";
import {
  defaultSpaceSelection,
  resolveSpaceSelection,
  type SpaceSelection,
} from "./space-selection.ts";
import { viewerNames } from "./viewer-presence.ts";
import {
  focusScene,
  sceneLocation,
  useWindowScene,
  WindowSceneRole,
  type WindowSceneRequest,
  type WindowSceneTarget,
} from "./window-scene.ts";
import {
  SidebarExpandButton,
  ToolbarPaletteButton,
  useSidebarCollapsed,
} from "./workbench-chrome.tsx";
import { WorkbenchContext, computerWorkbench, useWorkbench } from "./workbench-context.ts";
import { workbenchLink, workbenchSearchSchema, type WorkbenchSearch } from "./workbench-links.ts";
import { WorkbenchSidebar } from "./workbench-sidebar.tsx";
import { ViewerPresence, WorkbenchStatusBar } from "./workbench-status.tsx";
import { Workspace, WorkbenchLayer } from "./workspace-layout.tsx";

const REFUSALS: Record<RemoteRefusal, string> = {
  not_in_account: "This computer is not in your account, or it was unlinked. Check My computers.",
  grant_rejected: "This computer did not accept this connection credential. Please try again.",
  device_revoked:
    "This browser's access was revoked on this computer. If this was a mistake, run sigo devices restore on the computer and reconnect.",
  approval_denied:
    "This computer denied this browser's access request. If that wasn't you, check whether your account was compromised.",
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
 * 侧栏的段落折叠、Inbox 焦点和各电脑的 Inbox 流都保留；主区按电脑各挂一层（各电脑的连接状态互不串）。
 * 环境查询按环境身份缓存，外框读到的目录与主区是同一份。
 */
interface WorkbenchPageProps {
  search: WorkbenchSearch;
  initial: WindowSceneTarget | undefined;
}

/** 地址里的 Space 已失效（删掉了、core 没了）：换成只指这台电脑的地址（replace，不留历史记录）。 */
function useInvalidSpaceRedirect(
  environmentId: string,
  requested: string | undefined,
  invalid: boolean,
) {
  const router = useRouter();
  useLayoutEffect(() => {
    if (!invalid) return;
    const link = workbenchLink(environmentId);
    const location = router.parseLocation(router.history.location);
    if (location.pathname !== router.buildLocation(link).pathname) return;
    if (workbenchSearchSchema.parse(location.search).space !== requested) return;
    void router.navigate({ ...link, replace: true });
  }, [router, environmentId, requested, invalid]);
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
  const current = useCurrentTerminal();
  const workbench = useWorkbench();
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
  const selectedSpace = resolved.space ?? defaultSpace;
  useInvalidSpaceRedirect(
    environmentId,
    requestedSpace?.spaceId,
    resolved.invalid && state.phase === "idle",
  );
  // 新窗口直达的目标（共享链接、修饰键打开的新标签）也经窗口交接打开一次：焦点交给目标终端，标签按链接选好。
  const entered = useRef(false);
  const cache = useQueryClient();
  const initialCore =
    initial && directory?.cores.find((core) => core.coreId === sceneLocation(initial).coreId);
  const initialLive =
    initial?.kind === "terminal"
      ? initialCore?.terminals.some(
          (terminal) =>
            terminal.address === initial.reference.address && terminal.state !== "finished",
        )
      : initial?.kind === "workspace" &&
        requestedSpace?.spaceId === initial.spaceId &&
        requestedSpace.coreId === initial.coreId &&
        !!initialCore &&
        resolved.layoutKnown &&
        !resolved.invalid;
  useLayoutEffect(() => {
    if (!initial || !initialLive || entered.current || state.phase !== "idle") return;
    // 修饰键打开的新标签可能留在后台：等页面可见时再交焦点。
    function start() {
      if (!initial || document.hidden || entered.current) return;
      entered.current = true;
      const target = initial;
      void windowScene.open({
        resolve(signal, retry) {
          if (!retry) return target;
          return cache.fetchQuery(environmentQuery(client, host, "terminals")).then(() => {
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
  }, [initial, initialLive, state.phase, windowScene, client, cache, host]);
  // 就地呈现到哪台电脑（选中态 store）；没有时按地址。只订阅电脑，换 Space、换标签不重渲染外框。
  const { selection } = windowScene;
  const chosenEnvironment = useSyncExternalStore(
    selection.subscribe,
    () => selection.choice()?.environmentId,
  );
  const shownEnvironmentId = chosenEnvironment ?? environmentId;
  // 正在打开、等目标电脑挂上的工作区目标（别的电脑第一次打开）。
  const openingEnvironment =
    state.phase !== "idle" && request?.target?.kind === "workspace"
      ? request.target.environmentId
      : undefined;
  // 主区常挂（ADR-0028）：看过的电脑都留着一层，再回去是就地呈现；远程电脑的流量由挂载策略管。
  const [mounted, setMounted] = useState<readonly string[]>(() => [environmentId]);
  const wanted = [environmentId, shownEnvironmentId, openingEnvironment].filter(
    (id): id is string => !!id && !mounted.includes(id),
  );
  if (wanted.length > 0) setMounted([...mounted, ...new Set(wanted)]);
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
        !current.page && selectedSpace ? { ...selectedSpace, environmentId } : undefined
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
  return (
    <DeskShell sidebar={sidebar} sidebarCollapsed={sidebarCollapsed} dimMain={frameScopes.dimMain}>
      {mounted.map((id) => {
        const client = computerClient(workbench, id);
        const front = id === shownEnvironmentId;
        return (
          <WorkbenchContext
            key={environmentKey(client.target)}
            value={computerWorkbench(workbench, id)}
          >
            <ComputerSlot
              request={
                request?.target && sceneLocation(request.target).environmentId === id
                  ? request
                  : undefined
              }
              role={front ? (windowScene.blocksInput() ? "source" : "active") : "hidden"}
              sidebar={Boolean(sidebar)}
              routed={id === environmentId}
              terminal={id === environmentId ? current : NO_TERMINAL}
              selectedSpace={id === environmentId ? selectedSpace : undefined}
              leading={front ? leading : null}
            />
          </WorkbenchContext>
        );
      })}
      {state.phase === "opening" && (
        <div
          className="fixed right-3 bottom-1 z-10 bg-surface-ground px-2 text-label text-fg"
          role="status"
        >
          Opening…
        </div>
      )}
      {state.phase === "failed" && request && (
        <div
          className="fixed right-3 bottom-1 z-10 bg-surface-ground px-2 text-label text-fg"
          role="alert"
        >
          {state.error}{" "}
          <Button type="button" size="small" onClick={() => void windowScene.open(request.intent)}>
            Retry
          </Button>
        </div>
      )}
    </DeskShell>
  );
}

type CurrentTerminal = ReturnType<typeof useCurrentTerminal>;
const NO_TERMINAL: CurrentTerminal = { page: false, reference: undefined };

/** 地址里打开的终端（嵌套的终端路由）；不在终端页时 page 为 false。 */
function useCurrentTerminal() {
  const terminalMatch = useMatch({ from: TERMINAL_ROUTE, shouldThrow: false });
  return {
    page: terminalMatch !== undefined,
    reference: terminalMatch ? terminalFromParams(terminalMatch.params) : undefined,
  };
}

/** 一台电脑的主区一层。显示着的在上面；后台的照常挂着（ADR-0028），打开它时就地换到前台。 */
function ComputerSlot({
  request,
  role,
  sidebar,
  routed,
  terminal,
  selectedSpace,
  leading,
}: {
  /** 正在打开、目标在这台电脑上的意图：这台电脑拒绝或连不上时由这里判失败。 */
  request: WindowSceneRequest | undefined;
  role: "source" | "active" | "hidden";
  sidebar: boolean;
  /** 地址指的就是这台电脑。 */
  routed: boolean;
  terminal: CurrentTerminal;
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
    if (!request || !scene.isCurrent(request)) return;
    if (refused || (environment.isError && !environment.isFetching))
      scene.fail(
        request,
        refused
          ? "Lost access to the target computer."
          : "Could not reach the target computer. Please try again.",
      );
    else if (missingCore && !environment.isFetching)
      scene.fail(request, "Target core is offline. Please try again.");
  }, [request, refused, missingCore, environment.isError, environment.isFetching, scene]);
  // 打开别处没成（取消、失败）回到这一层时，焦点还给它的终端。
  const lastRole = useRef(role);
  useLayoutEffect(() => {
    if (lastRole.current === "source" && role === "active" && root.current)
      focusScene(root.current);
    lastRole.current = role;
  }, [role]);
  return (
    <WindowSceneRole value={role}>
      <div
        ref={root}
        className="window-scene-slot"
        data-scene-role={role}
        data-scene-handoff={!!request || undefined}
        inert={role === "hidden"}
        aria-hidden={role === "hidden" || undefined}
      >
        <ComputerMain
          environment={environment}
          sidebar={sidebar}
          routed={routed}
          terminal={terminal}
          selectedSpace={selectedSpace}
          newDevices={newDevices}
          leading={leading}
        />
      </div>
    </WindowSceneRole>
  );
}

/** 一台电脑的主区：连接、授权、失联与重连状态都属于这台电脑，换电脑时随 key 重新挂载。 */
function ComputerMain({
  environment,
  sidebar: hasSidebar,
  routed,
  terminal,
  selectedSpace,
  newDevices,
  leading,
}: {
  environment: ReturnType<typeof useEnvironmentQuery>;
  /** 外框是否画了侧栏：有侧栏时主区按 Main 画板分成标签栏、窗格区和状态栏。 */
  sidebar: boolean;
  /** 地址指的就是这台电脑。 */
  routed: boolean;
  /** 地址里打开的单个终端（只对地址所在的电脑）。 */
  terminal: CurrentTerminal;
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
  // 就地呈现到这台电脑的工作区时（地址随后跟上），单终端页先让给工作区。
  const { selection } = useWindowScene();
  const chosenHere = useSyncExternalStore(
    selection.subscribe,
    () => selection.choice()?.environmentId === environmentId,
  );
  const terminalPage = routed && terminal.page && !chosenHere;
  const current = terminalPage ? terminal.reference : undefined;
  // 单个终端页的在场投影（SIGO-115）：标签栏右侧写「iPhone 正在查看」。
  const [pageViewers, setPageViewers] = useState<readonly ControlHolder[]>([]);
  // 终端断线时保留已打开的视图，访问会话恢复期间画面留在当前页面。
  // 桌面连不上本机 core 时也保留上次读到的目录：工作台调暗留在原处，横幅压在上面（DeskStateCoreLost）。
  // Web 读不到远端电脑但之前读到过目录：工作台留在原处，窗格保留最后一帧并调暗，底部写失联多久（DeskStatePanes）。
  // 桌面主区看账号下另一台电脑（SIGO-112）时同样处理：那台电脑失联不是本机 core 断开。
  const companionPresence = useCompanionPresence();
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
  // 终端数据通道经 Companion（ADR-0028）：Companion 重启后本机窗格（桌面与本机浏览器）都递增 recoveries 重新附着。
  const recoveries =
    reconnect.snapshot.recoveries +
    computer.recoveries +
    (localCore ? companionPresence.restarts : 0);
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
    if (role === "hidden" || !terminalPage || !pageEnvironment || !pageCore || !pageAddress) return;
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
  if (authorize.isError)
    errorText = refusal
      ? REFUSALS[refusal]
      : "Connection failed. Make sure the computer is online and try again.";
  if (logout.isError) errorText = "Could not sign out. Please try again.";

  const workspacePage = result?.kind === "directory" && !terminalPage;
  const content = (
    <main className={hasSidebar ? "workbench" : undefined}>
      {environment.isPending && (
        <div role="status" className="flex items-center gap-3">
          <Skeleton className="h-4 w-48" />
          <span className="sr-only">
            {local ? "Looking for local core…" : "Verifying this browser…"}
          </span>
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
                <h1 id="unavailable-heading">Could not reach this computer</h1>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <Alert variant="destructive">
                <AlertDescription>
                  Make sure Companion and core are running on this computer, then try again.
                </AlertDescription>
              </Alert>
              <Button
                type="button"
                variant="primary"
                disabled={environment.isFetching}
                onClick={() => void environment.refetch()}
              >
                Retry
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
                    ? "Signed out of this computer"
                    : result.reason === "approval_denied"
                      ? "Access denied"
                      : "Could not open this computer"}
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
                Reconnect
              </Button>
              {/* 浏览器上没有侧栏可回：给回「我的电脑」的入口。 */}
              <Link
                to="/"
                className={cn(buttonVariants({ variant: "secondary" }), "text-fg! no-underline")}
              >
                Back to My computers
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
                <h1 id="local-owner-heading">Reopen local workbench</h1>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <Alert>
                <AlertDescription>
                  This page&apos;s local credential is no longer valid (Companion restarted, or the
                  one-time token in the URL was already used). Run sigo open on this computer to
                  open a fresh URL.
                </AlertDescription>
              </Alert>
            </CardContent>
          </section>
        </Card>
      )}
    </main>
  );

  const computerDisplayName =
    listedName || (result?.kind === "directory" ? result.directory.name : "") || "This computer";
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
                  message: `${computerDisplayName} core unreachable · showing last view before disconnect`,
                }),
              }
            : undefined,
      }}
    >
      {/* 单终端页下面工作区照常挂着（ADR-0028：终端常挂），从这一页点回 Space、标签也是就地呈现。 */}
      {result?.kind === "directory" && (
        <WorkbenchLayer hidden={!workspacePage}>
          <WindowSceneRole value={workspacePage ? role : "hidden"}>
            <Workspace
              directory={result.directory}
              selectedSpace={selectedSpace}
              refreshTerminals={environment.refetch}
              leading={workspacePage ? leading : null}
              notices={workspacePage ? notices : null}
            />
          </WindowSceneRole>
        </WorkbenchLayer>
      )}
      {!workspacePage && (
        <>
          <section className="workbench-tabs" aria-label="Tab bar">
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
  if (onboarding.isPending) return <div role="status">Opening…</div>;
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
