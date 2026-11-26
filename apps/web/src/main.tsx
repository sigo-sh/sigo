import type { TerminalDirectory, TerminalReference } from "@sigo/terminals/contract";
import { readTerminalLink } from "@sigo/terminals/contract";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type Dispatch, type SetStateAction } from "react";
import { createRoot } from "react-dom/client";

import { readAccountLaunch } from "./account-launch.ts";
import { AccountApp } from "./account-pages.tsx";
import { startAppearance } from "./appearance.ts";
import { ApprovalPolicySwitch, ApprovalRequests, WaitingForApproval } from "./approval-views.tsx";
import { DesktopAccount } from "./desktop-account.tsx";
import { DesktopCoreCard, DesktopCoreLost } from "./desktop-core.tsx";
import { DesktopDeviceNotices } from "./desktop-devices.tsx";
import { AccountIcon, DesktopSettings } from "./desktop-settings.tsx";
import { desktopWorkbench } from "./desktop-workbench.ts";
import { browserDeviceLabel } from "./device-label.ts";
import { DeviceList, NewDeviceNotices } from "./device-views.tsx";
import { TerminalList } from "./environment-views.tsx";
import { environmentHref, remoteEnvironment } from "./relay-route.ts";
import { remoteRefusal, type RemoteRefusal } from "./remote-access.ts";
import { officialService, serviceHome } from "./service-choice.ts";
import { TerminalObserver } from "./terminal-observer.tsx";
import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Skeleton,
} from "./ui/index.ts";
import { useDeviceActions, useNewDevices } from "./use-devices.ts";
import { useEnvironment } from "./use-environment.ts";
import { readSpaceSelection, useLocationSearch } from "./workbench-route.ts";
import { WorkbenchSidebar } from "./workbench-sidebar.tsx";
import { WorkspaceLayout } from "./workspace-layout.tsx";

import "./styles.css";

// 桌面设置页：「通用」与「账号与设备」（DeskDevices 画板）。
const settingsView = new URLSearchParams(window.location.search).get("view");
const desktopSettings =
  desktopWorkbench &&
  (settingsView === "account" || settingsView === "general" || settingsView === "appearance")
    ? settingsView
    : undefined;
const view =
  !desktopWorkbench && new URLSearchParams(window.location.search).get("view") === "devices"
    ? "devices"
    : "terminals";

function OpenTerminal({
  directory,
  reference,
  onConnectionEnd,
  draft,
  setDraft,
}: {
  directory: TerminalDirectory;
  reference: TerminalReference;
  onConnectionEnd: () => void;
  draft: string;
  setDraft: Dispatch<SetStateAction<string>>;
}) {
  const terminal =
    directory.environmentId === reference.environmentId
      ? directory.cores
          .find(({ coreId }) => coreId === reference.coreId)
          ?.terminals.find(({ address }) => address === reference.address)
      : undefined;
  return (
    <TerminalObserver
      reference={reference}
      title={terminal?.name || terminal?.title || reference.address}
      onConnectionEnd={onConnectionEnd}
      draft={draft}
      setDraft={setDraft}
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

/** 「我的电脑」：远程环境所属服务的账号首页。 */
function accountHome(service: URL) {
  const url = new URL("/", window.location.origin);
  url.searchParams.set("service", service.origin);
  return url.pathname + url.search;
}

function App() {
  const { environment, authorize, logout } = useEnvironment(view);
  const { confirm, revoke, approve, deny, policy } = useDeviceActions();
  // 工作台内导航（Inbox、⌘J、侧栏 Space）只改地址栏，目标终端随地址变化。
  const search = useLocationSearch();
  const target = readTerminalLink(search);
  const selectedSpace = target.kind === "directory" ? readSpaceSelection(search) : undefined;
  // 草稿按终端分开：Inbox 切到别的终端时不把上一个终端的草稿带过去。
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const draftKey = target.kind === "terminal" ? JSON.stringify(target.reference) : "";
  const draft = drafts[draftKey] ?? "";
  const setDraft: Dispatch<SetStateAction<string>> = (value) =>
    setDrafts((current) => ({
      ...current,
      [draftKey]: typeof value === "function" ? value(current[draftKey] ?? "") : value,
    }));
  // 终端断线时保留已打开的视图，访问会话恢复期间草稿留在当前页面。
  const terminalPage = view === "terminals" && target.kind === "terminal";
  const result = !environment.isError || terminalPage ? environment.data : undefined;
  const isTrusted = result?.kind === "directory" || result?.kind === "devices";
  // 受信设备在工作台各页都能看到「新设备已连接」；桌面直接连本机 core，不经 Access。
  const newDevices = useNewDevices(isTrusted && !desktopWorkbench);
  const refusal = authorize.isError ? remoteRefusal(authorize.error) : undefined;
  let errorText = "";
  if (authorize.isError)
    errorText = refusal
      ? REFUSALS[refusal]
      : "Could not connect. Check that the environment is available and try again.";
  if (logout.isError) errorText = "Could not sign out. Try again.";
  // Main 画板：受信后工作台左侧是 Inbox 与 Spaces 侧栏（目录页和终端页都有）。
  const sidebar = result?.kind === "directory" && target.kind !== "invalid" && (
    <WorkbenchSidebar
      directory={result.directory}
      current={target.reference}
      selectedSpace={selectedSpace}
    />
  );

  return (
    <>
      <header>
        <span>Sigo</span>
        {remoteEnvironment && <a href={accountHome(remoteEnvironment.service)}>我的电脑</a>}
        {desktopWorkbench && (
          <nav aria-label="Desktop">
            <span>Local core</span>
            <a
              href="/?view=account"
              aria-label="账号与设备"
              title="账号与设备"
              className="grid size-7.5 place-items-center rounded-md hover:bg-fill"
            >
              <span className="text-muted-foreground">
                <AccountIcon />
              </span>
            </a>
          </nav>
        )}
        {!desktopWorkbench && (isTrusted || environment.isError) && (
          <nav aria-label="Environment">
            {view === "devices" ? (
              <a href={environmentHref("/")}>全部终端</a>
            ) : (
              <a href={environmentHref("/?view=devices")}>设备</a>
            )}
            <Button
              type="button"
              variant="secondary"
              size="small"
              disabled={logout.isPending}
              onClick={() => logout.mutate(undefined, { onSuccess: () => setDrafts({}) })}
            >
              Sign out
            </Button>
          </nav>
        )}
      </header>
      <div className={sidebar ? "workbench-shell" : "contents"}>
        {sidebar}
        <main
          className={
            result?.kind === "directory" && target.kind === "directory" ? "workbench" : undefined
          }
        >
          {desktopWorkbench && result?.kind === "directory" && <DesktopCoreCard />}
          {desktopWorkbench && <DesktopAccount />}
          {desktopWorkbench && <DesktopDeviceNotices />}
          {desktopWorkbench && (
            <p>Closing this window keeps terminals running. Reopen Sigo to find them.</p>
          )}
          {environment.isPending && (
            <div role="status" className="flex items-center gap-3">
              <Skeleton className="h-4 w-48" />
              <span className="sr-only">
                {desktopWorkbench ? "Discovering local cores…" : "Checking this browser…"}
              </span>
            </div>
          )}
          {errorText && (
            <Alert variant="destructive">
              <AlertDescription>{errorText}</AlertDescription>
            </Alert>
          )}
          {desktopWorkbench && environment.isError && !result && (
            <DesktopCoreLost
              retrying={environment.isFetching}
              onRetry={() => void environment.refetch()}
            />
          )}
          {!desktopWorkbench && environment.isError && !result && (
            <Card asChild>
              <section aria-labelledby="unavailable-heading">
                <CardHeader>
                  <CardTitle>
                    <h1 id="unavailable-heading">Environment unavailable</h1>
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <Alert variant="destructive">
                    <AlertDescription>
                      {view === "devices"
                        ? "Check that the Companion is running, then retry."
                        : "Check that the Companion and core are running, then retry."}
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
              failed={(confirm.isError || revoke.isError) && view !== "devices"}
              onConfirm={(deviceId) => confirm.mutate(deviceId)}
              onRevoke={(deviceId) => revoke.mutate(deviceId)}
            />
          )}
          {result?.kind === "devices" && (
            <DeviceList
              devices={result.devices}
              now={environment.dataUpdatedAt}
              pending={revoke.isPending}
              failed={revoke.isError}
              onRevoke={(deviceId) => revoke.mutate(deviceId)}
            />
          )}
          {result?.kind === "devices" && (
            <ApprovalPolicySwitch
              policy={result.devices.policy}
              pending={policy.isPending}
              failed={policy.isError}
              onChange={(next) => policy.mutate(next)}
            />
          )}
          {result?.kind === "directory" && target.kind === "invalid" && (
            <Card asChild>
              <section>
                <CardHeader>
                  <CardTitle>
                    <a href={environmentHref("/")}>All terminals</a>
                    <h1>Terminal unavailable</h1>
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <Alert variant="destructive">
                    <AlertDescription>This terminal link is unavailable.</AlertDescription>
                  </Alert>
                </CardContent>
              </section>
            </Card>
          )}
          {result?.kind === "directory" && target.kind === "terminal" && (
            <OpenTerminal
              key={draftKey}
              directory={result.directory}
              reference={target.reference}
              onConnectionEnd={environment.refetch}
              draft={draft}
              setDraft={setDraft}
            />
          )}
          {result?.kind === "directory" && target.kind === "directory" && (
            <>
              <WorkspaceLayout
                key={result.directory.environmentId}
                directory={result.directory}
                refreshTerminals={environment.refetch}
                selectedSpace={selectedSpace}
              />
              <TerminalList directory={result.directory} />
              <Button
                type="button"
                variant="secondary"
                disabled={environment.isFetching}
                onClick={() => void environment.refetch()}
              >
                Refresh terminals
              </Button>
            </>
          )}
          {remoteEnvironment && (result?.kind === "disconnected" || result?.kind === "refused") && (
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
      </div>
    </>
  );
}

/** 没带服务地址打开：Web 只经账号和中继打开电脑，引导用户从服务的登录链接进入。 */
function MissingService() {
  return (
    <main data-layout="sign-in" className="flex w-full flex-1 flex-col gap-3">
      <h1 className="m-0 text-headline font-semibold">打开 Sigo</h1>
      <p className="m-0 text-body-lg">
        这个地址缺少服务参数。请从你的 Sigo 服务给出的链接打开，或在电脑上运行 sigo login
        后按提示的地址登录。
      </p>
    </main>
  );
}

// 主题与密度先写到根元素，首帧就按偏好上色。
startAppearance();

const root = document.getElementById("root");
if (!root) throw new Error("Missing application root.");
// 账号路径的启动入口：读地址里的服务、登录交接与短码（桌面工作台和远程环境页不走账号路径）。
const launch = desktopWorkbench || remoteEnvironment ? undefined : readAccountLaunch();
const serviceOrigin = launch?.service;
// 没带服务参数时去官方服务的账号首页（构建时配置了官方服务才有）。
const missingService = !desktopWorkbench && !remoteEnvironment && !serviceOrigin;
if (missingService && officialService) window.location.replace(serviceHome(officialService));

createRoot(root).render(
  <QueryClientProvider client={new QueryClient()}>
    {desktopSettings ? (
      <DesktopSettings page={desktopSettings} />
    ) : desktopWorkbench || remoteEnvironment ? (
      <App />
    ) : launch && serviceOrigin ? (
      <AccountApp service={serviceOrigin} launch={launch} />
    ) : officialService ? null : (
      <MissingService />
    )}
  </QueryClientProvider>,
);
