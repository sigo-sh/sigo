import {
  useState,
  type Dispatch,
  type FormEvent,
  type SetStateAction,
} from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type {
  TerminalDirectory,
  TerminalReference,
} from "@herdbeat/terminals/contract";
import { HTTPError } from "ky";
import { useEnvironment } from "./use-environment.js";
import { WorkspaceLayout } from "./workspace-layout.js";
import { TerminalObserver } from "./terminal-observer.js";
import { readTerminalLink } from "@herdbeat/terminals/contract";
import { ConfirmEnvironmentKey, RelayDirectory } from "./relay-directory.js";
import { DeviceList, TerminalList } from "./environment-views.js";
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
} from "./ui/index.js";
import "./styles.css";

const target = readTerminalLink(window.location.search);
const view =
  !desktopWorkbench &&
  new URLSearchParams(window.location.search).get("view") === "devices"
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
            <Button
              type="button"
              variant="secondary"
              size="small"
              disabled={logout.isPending}
              onClick={() =>
                logout.mutate(undefined, { onSuccess: () => setDraft("") })
              }
            >
              Sign out
            </Button>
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
          <div role="status" className="flex items-center gap-3">
            <Skeleton className="h-4 w-48" />
            <span className="sr-only">
              {desktopWorkbench
                ? "Discovering local cores…"
                : "Checking this browser…"}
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
        {result?.kind === "devices" && (
          <DeviceList
            devices={result.devices}
            pending={revoke.isPending}
            failed={revoke.isError}
            onRevoke={revoke.mutate}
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
        {canPair && (
          <Card asChild>
            <section aria-labelledby="pair-heading">
              <CardHeader>
                <CardTitle>
                  <h1 id="pair-heading">Pair this browser</h1>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p>
                  Enter an invitation code from the environment you want to
                  connect.
                </p>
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
                  <Button
                    type="submit"
                    variant="primary"
                    disabled={authorize.isPending}
                  >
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
