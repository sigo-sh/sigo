import type { TerminalDirectory, TerminalReference } from "@herdbeat/terminals/contract";
import { readTerminalLink } from "@herdbeat/terminals/contract";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HTTPError } from "ky";
import { useState, type Dispatch, type FormEvent, type SetStateAction } from "react";
import { createRoot } from "react-dom/client";

import { serviceOrigin } from "./account-api.ts";
import { AccountApp } from "./account-pages.tsx";
import { ApprovalPolicySwitch, ApprovalRequests, WaitingForApproval } from "./approval-views.tsx";
import { DesktopAccount } from "./desktop-account.tsx";
import { DesktopDeviceNotices } from "./desktop-devices.tsx";
import { AccountIcon, DesktopSettings } from "./desktop-settings.tsx";
import { desktopWorkbench } from "./desktop-workbench.ts";
import { browserDeviceLabel } from "./device-label.ts";
import { DeviceList, NewDeviceNotices } from "./device-views.tsx";
import { TerminalList } from "./environment-views.tsx";
import { environmentHref, remoteEnvironment } from "./relay-route.ts";
import { remoteRefusal, type RemoteRefusal } from "./remote-access.ts";
import { TerminalObserver } from "./terminal-observer.tsx";
import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Label,
  Skeleton,
} from "./ui/index.ts";
import { useDeviceActions, useNewDevices } from "./use-devices.ts";
import { useEnvironment } from "./use-environment.ts";
import { WorkspaceLayout } from "./workspace-layout.tsx";

import "./styles.css";

const target = readTerminalLink(window.location.search);
// 桌面「账号与设备」设置页（DeskDevices 画板）。
const desktopSettings =
  desktopWorkbench && new URLSearchParams(window.location.search).get("view") === "account";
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
  device_revoked: "这个浏览器已在电脑上被撤销访问，需要在电脑上重新信任后才能打开。",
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
  const [draft, setDraft] = useState("");
  // 终端断线时保留已打开的视图，访问会话恢复期间草稿留在当前页面。
  const terminalPage = view === "terminals" && target.kind === "terminal";
  const result = !environment.isError || terminalPage ? environment.data : undefined;
  const isPaired = result?.kind === "directory" || result?.kind === "devices";
  // 受信设备在工作台各页都能看到「新设备已连接」；桌面直接连本机 core，不经 Access。
  const newDevices = useNewDevices(isPaired && !desktopWorkbench);
  const canReconnect = result?.kind === "disconnected";
  const canPair = !remoteEnvironment && (result?.kind === "unpaired" || canReconnect);
  const refusal = authorize.isError ? remoteRefusal(authorize.error) : undefined;
  const authorizationStatus =
    authorize.error instanceof HTTPError && authorize.error.response.status;
  let errorText = "";
  if (authorize.isError && remoteEnvironment) {
    errorText = refusal
      ? REFUSALS[refusal]
      : "Could not connect. Check that the environment is available and try again.";
  } else if (authorize.isError) {
    if (authorizationStatus === 403)
      errorText = "This invitation is invalid or has already been used.";
    else if (authorizationStatus === 401)
      errorText = "This browser is not paired. Enter an invitation code to pair.";
    else errorText = "Could not connect. Check that the environment is available and try again.";
  }
  if (logout.isError) errorText = "Could not sign out. Try again.";

  function submitInvitation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const invitation = new FormData(event.currentTarget).get("invitation");
    if (typeof invitation === "string") authorize.mutate(invitation.trim());
  }

  return (
    <>
      <header>
        <span>Herdbeat</span>
        {remoteEnvironment && <a href={accountHome(remoteEnvironment.service)}>我的电脑</a>}
        {desktopWorkbench && (
          <nav aria-label="Desktop">
            <span>Local core</span>
            <a
              href="/?view=account"
              aria-label="账号与设备"
              title="账号与设备"
              className="grid size-[30px] place-items-center rounded-md hover:bg-fill"
            >
              <span className="text-muted-foreground">
                <AccountIcon />
              </span>
            </a>
          </nav>
        )}
        {!desktopWorkbench && (isPaired || environment.isError) && (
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
              onClick={() => logout.mutate(undefined, { onSuccess: () => setDraft("") })}
            >
              Sign out
            </Button>
          </nav>
        )}
      </header>
      <main
        className={
          result?.kind === "directory" && target.kind === "directory" ? "workbench" : undefined
        }
      >
        {desktopWorkbench && <DesktopAccount />}
        {desktopWorkbench && <DesktopDeviceNotices />}
        {desktopWorkbench && (
          <p>Closing this window keeps terminals running. Reopen Herdbeat to find them.</p>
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
        {environment.isError && !result && (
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
                    {desktopWorkbench
                      ? "Start a local core and retry. For a custom socket, set HC_SOCKET and relaunch Herdbeat."
                      : view === "devices"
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
        {isPaired && newDevices.data && (
          <ApprovalRequests
            requests={newDevices.data.approvals}
            now={newDevices.dataUpdatedAt}
            pending={approve.isPending || deny.isPending}
            failed={approve.isError || deny.isError}
            onApprove={(deviceId) => approve.mutate(deviceId)}
            onDeny={(deviceId) => deny.mutate(deviceId)}
          />
        )}
        {isPaired && newDevices.data && (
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
                  onClick={() => authorize.mutate(undefined)}
                >
                  重新连接
                </Button>
              </CardContent>
            </section>
          </Card>
        )}
        {canPair && (
          <Card asChild>
            <section aria-labelledby="pair-heading">
              <CardHeader>
                <CardTitle>
                  <h1 id="pair-heading">Pair this browser</h1>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p>Enter an invitation code from the environment you want to connect.</p>
                {canReconnect && (
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={authorize.isPending}
                    onClick={() => authorize.mutate(undefined)}
                  >
                    Reconnect this browser
                  </Button>
                )}
                <form onSubmit={submitInvitation}>
                  <Label htmlFor="invitation">Invitation code</Label>
                  <Input
                    id="invitation"
                    name="invitation"
                    type="password"
                    required
                    autoComplete="off"
                  />
                  <Button type="submit" variant="primary" disabled={authorize.isPending}>
                    Pair browser
                  </Button>
                </form>
              </CardContent>
            </section>
          </Card>
        )}
      </main>
    </>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Missing application root.");

createRoot(root).render(
  <QueryClientProvider client={new QueryClient()}>
    {desktopSettings ? (
      <DesktopSettings />
    ) : !remoteEnvironment && serviceOrigin ? (
      <AccountApp service={serviceOrigin} />
    ) : (
      <App />
    )}
  </QueryClientProvider>,
);
