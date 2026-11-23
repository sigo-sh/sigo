import type { FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type {
  TerminalDirectory,
  TerminalReference,
} from "@herdbeat/terminals/contract";
import { HTTPError } from "ky";
import { useEnvironment } from "./use-environment.js";
import { TerminalObserver } from "./terminal-observer.js";
import { readTerminalLink, terminalHref } from "./terminal-link.js";
import "./styles.css";

const target = readTerminalLink(window.location.search);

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
                        href={terminalHref({
                          environmentId: directory.environmentId,
                          coreId,
                          address: terminal.address,
                        })}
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
}: {
  directory: TerminalDirectory;
  reference: TerminalReference;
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
    />
  );
}

function App() {
  const { directory, authorize, logout } = useEnvironment();
  const result = directory.data;
  const isPaired = result?.kind === "directory";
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
        {(isPaired || directory.isError) && (
          <button
            type="button"
            className="secondary"
            disabled={logout.isPending}
            onClick={() => logout.mutate()}
          >
            Sign out
          </button>
        )}
      </header>
      <main>
        {directory.isPending && <p role="status">Checking this browser…</p>}
        {errorText && <p role="alert">{errorText}</p>}
        {directory.isError && (
          <section aria-labelledby="unavailable-heading">
            <h1 id="unavailable-heading">Environment unavailable</h1>
            <p role="alert">
              Check that the Companion and core are running, then retry.
            </p>
            <button
              type="button"
              disabled={directory.isFetching}
              onClick={() => void directory.refetch()}
            >
              Retry
            </button>
          </section>
        )}
        {isPaired && !directory.isError && target.kind === "invalid" && (
          <section>
            <a href="/">All terminals</a>
            <h1>Terminal unavailable</h1>
            <p role="alert">This terminal link is unavailable.</p>
          </section>
        )}
        {isPaired && !directory.isError && target.kind === "terminal" && (
          <OpenTerminal
            directory={result.directory}
            reference={target.reference}
          />
        )}
        {isPaired && !directory.isError && target.kind === "directory" && (
          <>
            <TerminalList directory={result.directory} />
            <button
              type="button"
              className="secondary"
              disabled={directory.isFetching}
              onClick={() => void directory.refetch()}
            >
              Refresh terminals
            </button>
          </>
        )}
        {canPair && !directory.isError && (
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
    <App />
  </QueryClientProvider>,
);
