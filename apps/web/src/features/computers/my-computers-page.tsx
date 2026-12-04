import type { AccountEnvironments } from "@sigo/relay/contract";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { Alert, AlertDescription, cn } from "../../ui/index.ts";
import { AccountHeader, LaptopIcon } from "../account/account-chrome.tsx";
import { DeleteAccountSection } from "../account/account-deletion.tsx";
import { accountEnvironmentsQuery } from "../account/account-session.ts";
import { workbenchLink } from "../workbench/workbench-links.ts";

// "My computers" (route `/`): WebEnvironments design board. The list is prefetched by the route loader,
// falling back to route loading/error states when unavailable; it refreshes every 10 seconds and keeps
// the previous list if a background refresh fails. Online status, latency, and last-seen time come from
// the Relay: Companion comes online after connecting to EnvironmentRelay with the environment key, and
// latency is the round-trip time from Companion to the Relay. Online computers show "Open ->", which
// issues a Relay-signed grant and opens their terminals over E2E encryption.

type Environment = AccountEnvironments["environments"][0];

function day(date: Date) {
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function offlineFor(since: Date, now: number) {
  const minutes = Math.max(0, Math.floor((now - since.getTime()) / 60_000));
  if (minutes < 60) return minutes < 1 ? "Offline" : `Offline ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Offline ${hours} ${hours === 1 ? "hour" : "hours"}`;
  const days = Math.floor(hours / 24);
  return `Offline ${days} ${days === 1 ? "day" : "days"}`;
}

function describe(environment: Environment, now: number) {
  if (environment.online)
    return {
      status: environment.latencyMs === null ? "Online" : `Online · ${environment.latencyMs} ms`,
      meta: `Linked ${day(environment.linkedAt)}`,
    };
  const { lastSeenAt } = environment;
  return {
    status: lastSeenAt ? offlineFor(lastSeenAt, now) : "Offline",
    meta: lastSeenAt
      ? `Computer off or Sigo not running · last online ${day(lastSeenAt)}`
      : `Computer off or Sigo not running · linked ${day(environment.linkedAt)}`,
  };
}

function EnvironmentRow({ environment, now }: { environment: Environment; now: number }) {
  const { status, meta } = describe(environment, now);
  const content = (
    <>
      <span className="grid size-9 flex-none place-items-center rounded-tile bg-fill-regular text-fg-muted">
        <LaptopIcon size={18} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-2">
          <span className="truncate text-body-lg font-semibold text-fg">{environment.name}</span>
          <span
            aria-hidden="true"
            className={cn(
              "size-1.75 flex-none rounded-capsule",
              environment.online ? "bg-status-done" : "border border-status-idle",
            )}
          />
          <span className="text-body-sm text-fg-muted">{status}</span>
        </span>
        <span className="text-body-sm text-fg-muted">{meta}</span>
      </span>
    </>
  );
  const row = "flex items-center gap-3.5 px-4.5 py-4";
  return (
    <li
      aria-label={environment.name}
      className={cn(
        "not-first:border-t not-first:border-line-hair",
        !environment.online && "opacity-60",
      )}
    >
      {environment.online ? (
        <Link
          {...workbenchLink(environment.id)}
          className={cn(row, "text-fg no-underline hover:bg-fill-strong")}
        >
          {content}
          <span className="w-22.5 flex-none text-right text-body-sm text-fg-muted">Open →</span>
        </Link>
      ) : (
        <div className={row}>{content}</div>
      )}
    </li>
  );
}

function EnvironmentList({ service }: { service: URL }) {
  const environments = useSuspenseQuery(accountEnvironmentsQuery(service));
  const { quota, environments: list } = environments.data;
  return (
    <>
      <p className="m-0 -mt-3 text-body-sm text-fg-muted">
        {list.length} / {quota} computers · phones and browsers don't use up a slot
      </p>
      {list.length >= quota && (
        <Alert className="text-status-attention">
          <AlertDescription>
            Computer limit reached ({list.length} / {quota}). Running sigo login on a new computer
            will not link it.
          </AlertDescription>
        </Alert>
      )}
      {list.length === 0 ? (
        <section
          aria-label="Computers"
          className="rounded-card border border-line px-4.5 py-8 text-center text-fg-muted"
        >
          No computers linked to this account yet.
        </section>
      ) : (
        <ul
          aria-label="Computers"
          className="m-0 flex list-none flex-col overflow-hidden rounded-card border border-line p-0"
        >
          {list.map((environment) => (
            <EnvironmentRow
              key={environment.id}
              environment={environment}
              now={environments.dataUpdatedAt}
            />
          ))}
        </ul>
      )}
    </>
  );
}

export function MyComputersPage({ service, name }: { service: URL; name: string }) {
  const environments = useSuspenseQuery(accountEnvironmentsQuery(service));
  return (
    <>
      <AccountHeader service={service} name={name} />
      <main data-layout="environments" className="flex flex-col gap-6">
        <div className="flex flex-col gap-1.5">
          <h1 className="m-0 text-headline font-semibold">My computers</h1>
          <p className="m-0">
            Connected through the Relay. Content is end-to-end encrypted; the Relay cannot see
            terminal text.
          </p>
        </div>
        <EnvironmentList service={service} />
        <p className="m-0 text-body-sm">
          Install Sigo on a computer and sign in as {name}; it will appear here automatically. On
          servers without a GUI, run <code className="font-mono">sigo login</code>.
        </p>
        <DeleteAccountSection
          service={service}
          name={name}
          environments={environments.data.environments.length}
        />
      </main>
    </>
  );
}
