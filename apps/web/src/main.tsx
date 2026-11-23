import {
  useState,
  type Dispatch,
  type FormEvent,
  type SetStateAction,
} from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { TrustedDevices } from "@herdbeat/access/contract";
import type {
  TerminalDirectory,
  TerminalReference,
} from "@herdbeat/terminals/contract";
import { HTTPError } from "ky";
import { useEnvironment } from "./use-environment.js";
import { WorkspaceLayout } from "./workspace-layout.js";
import { TerminalObserver } from "./terminal-observer.js";
import { readTerminalLink, terminalHref } from "@herdbeat/terminals/contract";
import { ConfirmEnvironmentKey, RelayDirectory } from "./relay-directory.js";
import {
  accountKey,
  environmentHref,
  isRelayPage,
  offeredKey,
  environmentKey,
  relayHref,
  relayOrigin,
  remoteEnvironment,
} from "./relay-route.js";
import { desktopWorkbench } from "./desktop-workbench.js";
import "./styles.css";

const target = readTerminalLink(window.location.search);
const view =
  !desktopWorkbench &&
  new URLSearchParams(window.location.search).get("view") === "devices"
    ? "devices"
    : "terminals";

function DeviceList({
  devices,
  pending,
  failed,
  onRevoke,
}: {
  devices: TrustedDevices;
  pending: boolean;
  failed: boolean;
  onRevoke: (deviceId: string) => void;
}) {
  return (
    <section aria-labelledby="devices-heading">
      <h1 id="devices-heading">Trusted devices</h1>
      {failed && <p role="alert">Could not revoke access. Try again.</p>}
      <table>
        <thead>
          <tr>
            <th scope="col">Device fingerprint</th>
            <th scope="col">Access</th>
          </tr>
        </thead>
        <tbody>
          {devices.deviceIds.map((deviceId) => (
            <tr key={deviceId}>
              <td>
                <code id={`device-${deviceId}`}>{deviceId}</code>
              </td>
              <td>
                {deviceId === devices.currentDeviceId ? (
                  "This browser"
                ) : (
                  <button
                    type="button"
                    className="secondary"
                    aria-describedby={`device-${deviceId}`}
                    disabled={pending}
                    onClick={() => onRevoke(deviceId)}
                  >
                    Revoke access
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function TerminalList({ directory }: { directory: TerminalDirectory }) {
  return (
    <section aria-labelledby="terminals-heading">
      <h1 id="terminals-heading">Terminals</h1>
      {directory.cores.every(({ terminals }) => terminals.length === 0) && (
        <p>There are no running terminals in this environment.</p>
      )}
      {directory.cores.map(({ coreId, terminals }) => (
        <table key={coreId}>
          <caption className="core">
            Core <code>{coreId}</code>
          </caption>
          <thead>
            <tr>
              <th scope="col">Terminal</th>
              <th scope="col">Address</th>
              <th scope="col">State</th>
            </tr>
          </thead>
          <tbody>
            {terminals.map((terminal) => {
              const title = terminal.name || terminal.title || terminal.address;
              return (
                <tr key={terminal.address}>
                  <th scope="row">
                    {terminal.state === "live" ? (
                      <a
                        href={environmentHref(
                          terminalHref({
                            environmentId: directory.environmentId,
                            coreId,
                            address: terminal.address,
                          }),
                        )}
                      >
                        {title}
                      </a>
                    ) : (
                      title
                    )}
                  </th>
                  <td>
                    <code>{terminal.address}</code>
                  </td>
                  <td>{terminal.state === "live" ? "Running" : "Finished"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ))}
    </section>
  );
}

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

function App() {
  const { environment, authorize, logout, revoke } = useEnvironment(view);
  const [draft, setDraft] = useState("");
  // 终端断线时保留已打开的视图，访问会话恢复期间草稿留在当前页面。
  const terminalPage = view === "terminals" && target.kind === "terminal";
  const result =
    !environment.isError || terminalPage ? environment.data : undefined;
  const isPaired = result?.kind === "directory" || result?.kind === "devices";
  const canReconnect = result?.kind === "disconnected";
  const canPair = result?.kind === "unpaired" || canReconnect;
  const authorizationStatus =
    authorize.error instanceof HTTPError && authorize.error.response.status;
  let errorText = "";
  if (authorize.isError) {
    if (authorizationStatus === 403)
      errorText = "This invitation is invalid or has already been used.";
    else if (authorizationStatus === 401)
      errorText =
        "This browser is not paired. Enter an invitation code to pair.";
    else
      errorText =
        "Could not connect. Check that the environment is available and try again.";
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
        {relayOrigin && (
          <a href={relayHref(relayOrigin)}>Remote environments</a>
        )}
        {desktopWorkbench && <span>Local core</span>}
        {!desktopWorkbench && (isPaired || environment.isError) && (
          <nav aria-label="Environment">
            {view === "devices" ? (
              <a href={environmentHref("/")}>All terminals</a>
            ) : (
              <a href={environmentHref("/?view=devices")}>Trusted devices</a>
            )}
            <button
              type="button"
              className="secondary"
              disabled={logout.isPending}
              onClick={() =>
                logout.mutate(undefined, { onSuccess: () => setDraft("") })
              }
            >
              Sign out
            </button>
          </nav>
        )}
      </header>
      <main
        className={
          result?.kind === "directory" && target.kind === "directory"
            ? "workbench"
            : undefined
        }
      >
        {desktopWorkbench && (
          <p>
            Closing this window keeps terminals running. Reopen Herdbeat to find
            them.
          </p>
        )}
        {environment.isPending && (
          <p role="status">
            {desktopWorkbench
              ? "Discovering local cores…"
              : "Checking this browser…"}
          </p>
        )}
        {errorText && <p role="alert">{errorText}</p>}
        {environment.isError && !result && (
          <section aria-labelledby="unavailable-heading">
            <h1 id="unavailable-heading">Environment unavailable</h1>
            <p role="alert">
              {desktopWorkbench
                ? "Start a local core and retry. For a custom socket, set HC_SOCKET and relaunch Herdbeat."
                : view === "devices"
                  ? "Check that the Companion is running, then retry."
                  : "Check that the Companion and core are running, then retry."}
            </p>
            <button
              type="button"
              disabled={environment.isFetching}
              onClick={() => void environment.refetch()}
            >
              Retry
            </button>
          </section>
        )}
        {result?.kind === "devices" && (
          <DeviceList
            devices={result.devices}
            pending={revoke.isPending}
            failed={revoke.isError}
            onRevoke={revoke.mutate}
          />
        )}
        {result?.kind === "directory" && target.kind === "invalid" && (
          <section>
            <a href={environmentHref("/")}>All terminals</a>
            <h1>Terminal unavailable</h1>
            <p role="alert">This terminal link is unavailable.</p>
          </section>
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
            <button
              type="button"
              className="secondary"
              disabled={environment.isFetching}
              onClick={() => void environment.refetch()}
            >
              Refresh terminals
            </button>
          </>
        )}
        {canPair && (
          <section aria-labelledby="pair-heading">
            <h1 id="pair-heading">Pair this browser</h1>
            <p>
              Enter an invitation code from the environment you want to connect.
            </p>
            {canReconnect && (
              <button
                type="button"
                className="secondary"
                disabled={authorize.isPending}
                onClick={() => authorize.mutate(undefined)}
              >
                Reconnect this browser
              </button>
            )}
            <form onSubmit={submitInvitation}>
              <label htmlFor="invitation">Invitation code</label>
              <input
                id="invitation"
                name="invitation"
                type="password"
                required
                autoComplete="off"
              />
              <button type="submit" disabled={authorize.isPending}>
                Pair browser
              </button>
            </form>
          </section>
        )}
      </main>
    </>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Missing application root.");

createRoot(root).render(
  <QueryClientProvider client={new QueryClient()}>
    {offeredKey ? (
      <ConfirmEnvironmentKey />
    ) : !isRelayPage ||
      (relayOrigin &&
        remoteEnvironment &&
        accountKey(relayOrigin) &&
        environmentKey) ? (
      <App />
    ) : (
      <RelayDirectory relay={relayOrigin} />
    )}
  </QueryClientProvider>,
);
