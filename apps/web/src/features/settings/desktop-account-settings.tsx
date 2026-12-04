import type { AccountProvider } from "@sigo/accounts/contract";

import { Alert, AlertDescription, Button, cn, Skeleton } from "../../ui/index.ts";
import { officialService } from "../account/service-choice.ts";
import { DesktopSignIn, linkText } from "../desktop/desktop-account.tsx";
import type { DesktopAccountState, DesktopEnvironments } from "../desktop/desktop-workbench.ts";
import {
  useDesktopAccount,
  useDesktopEnvironments,
  useDesktopSignOut,
} from "../desktop/use-desktop.ts";
import { useEnvironmentProjection } from "../environment/environment-projection.ts";
import { useLocalClient } from "../environment/use-local-environment.ts";

// Account and "My computers" sections of the "Account & devices" settings tab (DeskDevices board): Account and
// "My computers" come from the Account Service (main process holds Bearer), while devices, approval requests,
// and the "Require approval for new devices" toggle come from the local Environment (main process forwards to
// the managed Companion) and work even without signing in.

const PROVIDER_NAMES: Partial<Record<AccountProvider, string>> = {
  github: "GitHub",
  google: "Google",
  apple: "Apple",
};

type Environment = DesktopEnvironments["environments"][number];

function day(date: Date) {
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function offlineFor(since: Date, now: number) {
  const minutes = Math.max(0, Math.floor((now - since.getTime()) / 60_000));
  if (minutes < 60) return minutes < 1 ? "Offline" : `Offline ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Offline ${hours} ${hours === 1 ? "hour" : "hours"}`;
  const days = Math.floor(hours / 24);
  return `Offline for ${days} ${days === 1 ? "day" : "days"}`;
}

/** Local scale summary ("2 cores · 14 terminals"), reusing the shared environment projection. */
function useLocalScale() {
  const client = useLocalClient();
  const stream = useEnvironmentProjection(client, true, Boolean(client));
  const directory = stream.projection?.directory;
  if (!directory) return undefined;
  const { cores } = directory;
  // Directory also includes exited terminals; count only live ones.
  const terminals = cores.reduce(
    (sum, core) => sum + core.terminals.filter(({ state }) => state === "live").length,
    0,
  );
  return `${cores.length} ${cores.length === 1 ? "core" : "cores"} · ${terminals} ${terminals === 1 ? "terminal" : "terminals"}`;
}

function describe(environment: Environment, now: number, scale: string | undefined) {
  if (environment.online)
    return {
      status: "Online",
      meta:
        (environment.self && scale) ||
        (environment.latencyMs === null ? "Online" : `Latency ${environment.latencyMs} ms`),
    };
  const { lastSeenAt } = environment;
  return {
    status: lastSeenAt ? offlineFor(lastSeenAt, now) : "Offline",
    meta: lastSeenAt ? `Last online ${day(lastSeenAt)}` : `Linked ${day(environment.linkedAt)}`,
  };
}

function ComputerRow({
  environment,
  now,
  scale,
}: {
  environment: Environment;
  now: number;
  scale: string | undefined;
}) {
  const { status, meta } = describe(environment, now, scale);
  return (
    <li
      aria-label={environment.name}
      className="flex items-center gap-3.5 px-4 py-3.5 not-first:border-t not-first:border-line-hair"
    >
      <span
        aria-hidden="true"
        className={cn(
          "size-1.75 flex-none rounded-capsule",
          environment.online ? "bg-status-done" : "border border-status-idle",
        )}
      />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-2">
          <span className="truncate font-medium text-fg">{environment.name}</span>
          {environment.self && (
            <span className="flex h-4.5 items-center rounded-tile bg-accent-dim px-1.5 text-caption font-medium text-accent">
              This computer
            </span>
          )}
        </span>
        <span className="text-body-sm text-fg-subtle">{meta}</span>
      </span>
      <span className="text-body-sm text-fg-muted">{status}</span>
    </li>
  );
}

function Computers() {
  const environments = useDesktopEnvironments(true);
  const scale = useLocalScale();
  const data = environments.data;
  return (
    <section aria-labelledby="computers-heading" className="flex flex-col gap-2.5">
      <div className="flex items-baseline gap-3">
        <h2 id="computers-heading" className="m-0 flex-1 text-body font-semibold">
          My computers
        </h2>
        {data && (
          <span className="text-body-sm text-fg-subtle">
            {data.environments.length} / {data.quota} computers · phones and browsers don't use up a
            slot
          </span>
        )}
      </div>
      {environments.isPending && <Skeleton className="h-15.5 w-full" />}
      {!data && environments.isError && (
        <div className="flex flex-col items-start gap-2">
          <Alert variant="destructive">
            <AlertDescription>
              Could not load computers on your account. Check your network and try again.
            </AlertDescription>
          </Alert>
          <Button type="button" variant="secondary" onClick={() => void environments.refetch()}>
            Retry
          </Button>
        </div>
      )}
      {data && (
        <ul className="m-0 flex list-none flex-col overflow-hidden rounded-card border border-line-hair p-0 text-body">
          {data.environments.map((environment) => (
            <ComputerRow
              key={environment.id}
              environment={environment}
              now={environments.dataUpdatedAt}
              scale={scale}
            />
          ))}
        </ul>
      )}
      <p className="m-0 text-body-sm text-fg-subtle">
        Install Sigo on another computer and sign in to the same account, and it appears here
        automatically. Servers without a GUI run{" "}
        <code className="font-mono text-fg">sigo login</code>.
      </p>
    </section>
  );
}

function SignedInAccount({
  state,
}: {
  state: Extract<DesktopAccountState, { kind: "signed_in" }>;
}) {
  const signOut = useDesktopSignOut();
  const provider = state.provider && PROVIDER_NAMES[state.provider];
  return (
    <section aria-label="Account" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3.5">
        <span
          aria-hidden="true"
          className="grid size-10 flex-none place-items-center rounded-capsule bg-accent-dim text-title font-semibold text-accent"
        >
          {state.account.name.slice(0, 1).toUpperCase()}
        </span>
        <span className="flex min-w-50 flex-1 flex-col gap-0.5">
          <span className="text-title font-semibold">{state.account.name}</span>
          <span className="text-body-sm text-fg-subtle">
            {provider ? `${provider} sign-in` : state.account.email} ·{" "}
            {officialService?.host === state.server ? "official server" : state.server} · end-to-end
            encrypted
          </span>
        </span>
        <Button
          type="button"
          variant="outline"
          size="small"
          loading={signOut.isPending}
          onClick={() => signOut.mutate()}
        >
          Sign out
        </Button>
      </div>
      {state.link !== "linked" && (
        <Alert variant="destructive">
          <AlertDescription>{linkText(state)}</AlertDescription>
        </Alert>
      )}
      {signOut.isError && (
        <Alert variant="destructive">
          <AlertDescription>Failed to sign out. Please try again.</AlertDescription>
        </Alert>
      )}
    </section>
  );
}

/** Account (or sign-in entry) and My computers; devices section follows in SettingsDialog. */
export function AccountSections() {
  const state = useDesktopAccount().data;
  if (!state) return <Skeleton className="h-10 w-full" />;
  if (state.kind === "unavailable")
    return (
      <section aria-label="Account" className="text-body text-fg-muted">
        No account service configured. This computer can only be used locally; other devices cannot
        connect through an account.
      </section>
    );
  if (state.kind !== "signed_in") return <DesktopSignIn state={state} />;
  return (
    <>
      <SignedInAccount state={state} />
      <Computers />
    </>
  );
}
