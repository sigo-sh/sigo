import type { ControlHolder, TerminalDirectory, TerminalReference } from "@sigo/terminals/contract";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { ApprovalRequests, WaitingForApproval } from "../../approval-views.tsx";
import { CoreLinkContext, useComputerLoss, useCoreReconnect } from "../../core-link.ts";
import { DesktopCoreLost, DesktopCoreLostFooter } from "../../desktop-core-lost.tsx";
import { useDeviceNoticeCount } from "../../desktop-devices.tsx";
import { SettingsShell } from "../../desktop-settings.tsx";
import { DesktopWelcome } from "../../desktop-welcome.tsx";
import { browserDeviceLabel } from "../../device-label.ts";
import { NewDeviceNotices } from "../../device-views.tsx";
import { layoutQuery } from "../../layout-api.ts";
import { reclaimTakenTerminal } from "../../pane-reclaim.ts";
import { remoteRefusal, type RemoteRefusal } from "../../remote-access.ts";
import { useShortcut } from "../../shortcuts.ts";
import { StandaloneNewTerminal } from "../../standalone-new-terminal.tsx";
import { TerminalObserver } from "../../terminal-observer.tsx";
import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Skeleton,
} from "../../ui/index.ts";
import { useDesktopEnvironments, useOnboarding } from "../../use-desktop.ts";
import { useDeviceActions, useNewDevices } from "../../use-devices.ts";
import { useEnvironment } from "../../use-environment.ts";
import { viewerNames } from "../../viewer-presence.ts";
import { Workspace } from "../../workspace-layout.tsx";
import { resolveSpaceSelection, type SpaceSelection } from "./space-selection.ts";
import { SidebarExpandButton, useSidebarCollapsed } from "./workbench-chrome.tsx";
import { useWorkbench } from "./workbench-context.ts";
import {
  readWorkbenchView,
  settingsLink,
  workbenchLink,
  type SettingsView,
  type WorkbenchSearch,
} from "./workbench-links.ts";
import { WorkbenchSidebar } from "./workbench-sidebar.tsx";
import { ViewerPresence, WorkbenchStatusBar } from "./workbench-status.tsx";

// 桌面设置页：「通用」「外观」「账号与设备」；Web 设置壳只开「外观」和「账号与设备」（底栏齿轮）。
// Web 旧的 `devices` 设备页并进「账号与设备」。过渡：SIGO-124 改成 `/settings/$section` 后删除。
function settingsPage(shell: "desktop" | "browser", view: SettingsView | undefined) {
  if (shell === "desktop") return view === "devices" ? undefined : view;
  if (view === "devices") return "account";
  return view === "general" ? undefined : view;
}

function OpenTerminal({
  directory,
  reference,
  onConnectionEnd,
  onViewers,
}: {
  directory: TerminalDirectory;
  reference: TerminalReference;
  onConnectionEnd: () => void;
  onViewers: (viewers: readonly ControlHolder[]) => void;
}) {
  const core =
    directory.environmentId === reference.environmentId
      ? directory.cores.find(({ coreId }) => coreId === reference.coreId)
      : undefined;
  const terminal = core?.terminals.find(({ address }) => address === reference.address);
  return (
    <TerminalObserver
      reference={reference}
      title={terminal?.name || terminal?.title || reference.address}
      coreName={directory.cores.length > 1 ? core?.name || undefined : undefined}
      onConnectionEnd={onConnectionEnd}
      onViewers={onViewers}
    />
  );
}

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
) {
  const { client, environmentId } = useWorkbench();
  const navigate = useNavigate();
  const coreId =
    requested && directory?.cores.some((core) => core.coreId === requested.coreId)
      ? requested.coreId
      : "";
  // 与侧栏 Spaces 段同一个布局查询（同一份缓存）；重读期间不下结论，新建的空间写回缓存前不会被当成无效。
  const layout = useQuery(layoutQuery(coreId ? client : undefined, coreId));
  const settled = layout.isSuccess && !layout.isFetching;
  const spaceIds = settled ? (layout.data.value?.spaces ?? []).map(({ id }) => id) : undefined;
  const { space, invalid } = resolveSpaceSelection(requested, directory, spaceIds);
  useEffect(() => {
    if (invalid) void navigate({ ...workbenchLink(environmentId), replace: true });
  }, [invalid, navigate, environmentId]);
  return space;
}

function App({ search }: { search: WorkbenchSearch }) {
  const { shell, environmentId, local } = useWorkbench();
  const desktop = shell === "desktop";
  const navigate = useNavigate();
  const router = useRouter();
  const { environment, authorize, logout } = useEnvironment("terminals");
  const { confirm, revoke, approve, deny } = useDeviceActions();
  const { collapsed: sidebarCollapsed, toggle: toggleSidebar } = useSidebarCollapsed();
  // 侧栏收起和设置由统一键位层分发；⌘, 只有桌面接（Web 留给浏览器）。
  useShortcut("toggle-sidebar", toggleSidebar);
  useShortcut("settings", () => {
    if (desktop) void navigate(settingsLink(environmentId, "general"));
  });
  // ⌘⇧T 接回被别处接管的终端（DeskStatePanes「接回来」）；只有桌面接，Web 上留给浏览器。
  useShortcut("reclaim-control", reclaimTakenTerminal);
  // 工作台内导航（Inbox、⌘J、侧栏 Space）经 router 改地址，不整页重载；目标终端和空间随 search 变化。
  const target = readWorkbenchView(environmentId, search);
  const requestedSpace = target.kind === "directory" ? target.space : undefined;
  const current = target.kind === "terminal" ? target.reference : undefined;
  const terminalKey = current ? JSON.stringify(current) : "";
  // 单个终端页的在场投影（SIGO-115）：标签栏右侧写「iPhone 正在查看」。
  const [pageViewers, setPageViewers] = useState<readonly ControlHolder[]>([]);
  // 终端断线时保留已打开的视图，访问会话恢复期间画面留在当前页面。
  // 桌面连不上本机 core 时也保留上次读到的目录：工作台调暗留在原处，横幅压在上面（DeskStateCoreLost）。
  // Web 读不到远端电脑但之前读到过目录：工作台留在原处，窗格保留最后一帧并调暗，底部写失联多久（DeskStatePanes）。
  // 桌面主区看账号下另一台电脑（SIGO-112）时同样处理：那台电脑失联不是本机 core 断开。
  const terminalPage = target.kind === "terminal";
  const remoteComputer = !local;
  const computer = useComputerLoss(
    remoteComputer && environment.isError && environment.data?.kind === "directory",
    environment.errorUpdatedAt,
  );
  const localCore = local;
  // 桌面主区看账号下另一台电脑（SIGO-112）。
  const desktopComputer = desktop && !local;
  const result =
    !environment.isError || terminalPage || localCore || computer.lost
      ? environment.data
      : undefined;
  const coreLost = localCore && environment.isError;
  const selectedSpace = useSelectedSpace(
    requestedSpace,
    result?.kind === "directory" ? result.directory : undefined,
  );
  // 桌面看另一台电脑时，失联条写账号「我的电脑」里的名字（与侧栏组头一致），不写那台电脑报的主机名。
  const listed = useDesktopEnvironments(desktopComputer).data?.environments;
  const listedName = listed?.find(({ id }) => id === environmentId)?.name;
  const reconnect = useCoreReconnect(environment);
  const recoveries = reconnect.snapshot.recoveries + computer.recoveries;
  const isTrusted = result?.kind === "directory" || result?.kind === "devices";
  // 受信设备在工作台各页都能看到「新设备已连接」；桌面直接连本机 core，不经 Access。
  const newDevices = useNewDevices(isTrusted && !desktop);
  // 桌面的新设备与批准请求在设置页「账号与设备」处理，账号入口上带待处理数。
  const deviceNotices = useDeviceNoticeCount();
  const refusal = authorize.isError ? remoteRefusal(authorize.error) : undefined;
  let errorText = "";
  if (authorize.isError) errorText = refusal ? REFUSALS[refusal] : "连接失败，确认电脑在线后重试。";
  if (logout.isError) errorText = "退出没有成功，请重试。";
  // 底栏入口与角标：桌面路径和 Web 路径各用自己的设置页；设备通知数两边来源不同。
  const webNoticeCount = newDevices.data
    ? newDevices.data.approvals.length + newDevices.data.devices.length
    : 0;
  const chrome = {
    accountHref: router.buildLocation(settingsLink(environmentId, "account")).href,
    settingsHref: router.buildLocation(
      settingsLink(environmentId, desktop ? "general" : "appearance"),
    ).href,
    noticeCount: desktop ? deviceNotices : webNoticeCount,
    addPhone: desktop,
  };
  // Main 画板：受信后工作台左侧是 Inbox 与 Spaces 侧栏（目录页和终端页都有）。
  // 桌面连不上本机 core（或读不到主区那台电脑）时也保留侧栏和底栏，账号、设置和别的电脑才有入口。
  const sidebar = target.kind !== "invalid" && (result?.kind === "directory" || desktop) && (
    <WorkbenchSidebar
      directory={result?.kind === "directory" ? result.directory : undefined}
      current={current}
      selectedSpace={selectedSpace}
      chrome={chrome}
      onCollapse={toggleSidebar}
    />
  );
  // 侧栏收起后，展开按钮放在标签栏最左侧。
  const leading = sidebarCollapsed ? <SidebarExpandButton onExpand={toggleSidebar} /> : null;

  const workspacePage = result?.kind === "directory" && target.kind === "directory";
  const content = (
    <main className={sidebar ? "workbench" : undefined}>
      {environment.isPending && (
        <div role="status" className="flex items-center gap-3">
          <Skeleton className="h-4 w-48" />
          <span className="sr-only">{desktop ? "正在查找本机 core…" : "正在核对这个浏览器…"}</span>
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
          deviceName={browserDeviceLabel().name}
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
      {result?.kind === "directory" && target.kind === "invalid" && (
        <Card asChild>
          <section>
            <CardHeader>
              <CardTitle>
                <Link {...workbenchLink(environmentId)}>全部终端</Link>
                <h1>终端不可用</h1>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <Alert variant="destructive">
                <AlertDescription>终端链接已失效。</AlertDescription>
              </Alert>
            </CardContent>
          </section>
        </Card>
      )}
      {result?.kind === "directory" && current && (
        <OpenTerminal
          // 本机 core 断开后恢复：换 key 重新挂载，重新连上终端流。
          key={`${terminalKey}:${recoveries}`}
          directory={result.directory}
          reference={current}
          onConnectionEnd={environment.refetch}
          onViewers={setPageViewers}
        />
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
            </CardContent>
          </section>
        </Card>
      )}
    </main>
  );

  // 横幅在主区顶部、说明和连接日志在主区底部，中间是调暗的最后一帧（窗格区是纵向 flex，底部一行靠 order 排到最后）。
  const notices = (
    <>
      {coreLost && (
        <DesktopCoreLost
          reconnect={reconnect.snapshot}
          retrying={environment.isFetching}
          hasFrame={Boolean(result)}
          onRetry={reconnect.retryNow}
        />
      )}
      {content}
      {coreLost && <DesktopCoreLostFooter />}
    </>
  );
  // Main 画板四块：侧栏 ｜ 标签栏 / 窗格区 / 状态栏。各块内容归线 F（侧栏）和线 G（标签栏、窗格区、状态栏）。
  // 目录页的标签栏和窗格区由 Workspace 给出（选中的标签、焦点窗格在那一层）；终端页只有一个终端。
  if (sidebar)
    return (
      <CoreLinkContext
        value={{
          lost: coreLost || computer.lost,
          recoveries,
          computer:
            computer.lost && result?.kind === "directory"
              ? {
                  name: listedName || result.directory.name || "这台电脑",
                  since: computer.since,
                  retrying: environment.isFetching,
                  retry: () => void environment.refetch(),
                }
              : undefined,
        }}
      >
        <div
          className="workbench-shell"
          data-sidebar={sidebarCollapsed ? "collapsed" : "expanded"}
          data-core={coreLost ? "lost" : undefined}
        >
          {sidebar}
          {workspacePage ? (
            <Workspace
              key={result.directory.environmentId}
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
                {current && <ViewerPresence names={viewerNames([pageViewers], desktop)} />}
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
        </div>
      </CoreLinkContext>
    );
  return content;
}

/** 桌面入口：首次启动先走引导（DeskCoreMissing），走完后直接进工作台。读不到引导状态时不拦着。 */
function DesktopEntry({ search }: { search: WorkbenchSearch }) {
  const onboarding = useOnboarding();
  if (onboarding.isPending) return null;
  if (onboarding.data?.pending) return <DesktopWelcome />;
  return <App search={search} />;
}

/**
 * `/computers/$environmentId` 的页面：设置页（过渡，见 settingsPage）、桌面工作台（先过首次引导）或经中继打开的电脑。
 * 工作台身份由外层的 WorkbenchContext 给出。
 */
export function WorkbenchPage({ search }: { search: WorkbenchSearch }) {
  const { shell, service } = useWorkbench();
  const settings = settingsPage(shell, search.view);
  if (settings)
    return shell === "desktop" ? (
      <SettingsShell page={settings} platform="desktop" />
    ) : (
      <SettingsShell page={settings} platform="web" {...(service && { service })} />
    );
  if (shell === "desktop") return <DesktopEntry search={search} />;
  return <App search={search} />;
}
