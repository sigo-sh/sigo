import type { ControlHolder, TerminalDirectory, TerminalReference } from "@sigo/terminals/contract";
import { getRouteApi, Link } from "@tanstack/react-router";
import { createContext, use, useEffect, useEffectEvent, useState } from "react";

import {
  Alert,
  AlertDescription,
  buttonVariants,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  cn,
  Skeleton,
} from "../../ui/index.ts";
import { useComputerInbox } from "../inbox/inbox-api.ts";
import { useCoreLink } from "../workbench/core-link.ts";
import {
  isMachineTargetIdentityMismatch,
  isMachineTargetOffline,
  machineTargetPaneBarText,
  useMachineTargetRecovery,
} from "../workbench/machine-target-status.ts";
import { paneEntry } from "../workbench/pane-status.ts";
import { SingleTerminalStage } from "../workbench/single-terminal-stage.tsx";
import { TerminalObserver, type TargetLoss } from "../workbench/terminal-observer.tsx";
import { useNow } from "../workbench/use-now.ts";
import { useWorkbench } from "../workbench/workbench-context.ts";
import { workbenchLink } from "../workbench/workbench-links.ts";
import { TERMINAL_ROUTE } from "./terminal-links.ts";

// Terminal view page `/computers/$environmentId/terminals/$coreId/$terminalId`. Sidebar, computer connection, and core loss/recovery
// are managed by the parent workbench route: it passes the directory and connection callbacks via TerminalPageHost, while this page handles only the terminal stream and input.

const route = getRouteApi(TERMINAL_ROUTE);

/** Props provided by the workbench to the terminal page. */
export interface TerminalPageHost {
  /** Terminal directory of the computer in the main area (last read snapshot during loss). */
  readonly directory: TerminalDirectory;
  /** Number of recoveries after core or computer disconnects: changing this remounts and reconnects the terminal stream. */
  readonly recoveries: number;
  /** Re-read this computer's terminal directory (triggers a fresh fetch); resolves when done. */
  readonly refreshTerminals: () => Promise<unknown>;
  /** Notify the workbench to re-read the environment when a terminal stream ends (disconnect or close). */
  readonly onConnectionEnd: () => void;
  /** Other active observers (SIGO-115): displays e.g. "iPhone observing" on the right side of the tab bar. */
  readonly onViewers: (viewers: readonly ControlHolder[]) => void;
}

export const TerminalPageHostContext = createContext<TerminalPageHost | undefined>(undefined);

function useTerminalPageHost(): TerminalPageHost {
  const host = use(TerminalPageHostContext);
  if (!host) throw new Error("The terminal page must be rendered inside the computer workbench.");
  return host;
}

/** Targeted terminal cannot be opened: invalid link or no longer exists. Offers a link back to the computer workbench instead of a blank screen. */
function TerminalUnavailable({ environmentId, reason }: { environmentId: string; reason: string }) {
  return (
    <Card asChild>
      <section aria-labelledby="terminal-unavailable-heading" data-slot="terminal-unavailable">
        <CardHeader>
          <CardTitle>
            <h1 id="terminal-unavailable-heading">Terminal unavailable</h1>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col items-start gap-3">
          <Alert variant="destructive">
            <AlertDescription>{reason}</AlertDescription>
          </Alert>
          {/* Global `a` accent color overrides button text color; explicitly apply button foreground and remove underline. */}
          <Link
            {...workbenchLink(environmentId)}
            className={cn(
              buttonVariants({ variant: "primary" }),
              "text-fg-on-primary! no-underline",
            )}
          >
            Back to workbench
          </Link>
        </CardContent>
      </section>
    </Card>
  );
}

/**
 * Terminal view page: looks up the terminal in the directory using route params. If the directory belongs to this computer yet the terminal is missing,
 * first ask the workbench to re-read the directory (Web terminal directory does not poll, so newly created terminals are absent from cache);
 * only show the recoverable error state if it is still missing after that re-read, showing neither error nor stream while rechecking.
 * Once found (or when the directory belongs to another environment and cannot be checked), connect the stream; finished terminals show exit status without opening a stream.
 */
export function TerminalRoutePage() {
  const { environmentId, coreId, terminalId } = route.useParams();
  const reference = { environmentId, coreId, address: terminalId };
  // Reset the "rechecked" state whenever the terminal reference changes.
  return <TerminalView key={JSON.stringify(reference)} reference={reference} />;
}

export function TerminalView({
  reference,
  onFirstScreen,
}: {
  reference: TerminalReference;
  /** Staged off screen until its first screen arrives (SIGO-344). */
  onFirstScreen?: (() => void) | undefined;
}) {
  const { directory, recoveries, refreshTerminals, onConnectionEnd, onViewers } =
    useTerminalPageHost();
  const coreLink = useCoreLink();
  const { environmentId, coreId, address } = reference;
  const sameComputer = directory.environmentId === environmentId;
  const core = sameComputer ? directory.cores.find((entry) => entry.coreId === coreId) : undefined;
  const terminal = core?.terminals.find((entry) => entry.address === address);
  const missing = sameComputer && !terminal;
  const { inbox, disconnected } = useComputerInbox(environmentId);
  const now = useNow();
  const machine = core?.machine;
  const machineOffline = isMachineTargetOffline(machine);
  const machineRecoveries = useMachineTargetRecovery(coreId, machine);
  const targetLoss: TargetLoss | undefined =
    machine && machineOffline
      ? {
          scope: "machine_target",
          name: machine.name,
          state: machine.state,
          since: machine.since,
          message: machineTargetPaneBarText(machine, now),
          allowRetry: !isMachineTargetIdentityMismatch(machine),
          retry: () => void refreshTerminals(),
        }
      : undefined;
  // Directory re-read triggered after opening this address; do not declare the terminal missing until it completes.
  const [rechecked, setRechecked] = useState(false);
  const recheck = useEffectEvent(() => {
    void refreshTerminals().finally(() => setRechecked(true));
  });
  useEffect(() => {
    if (missing && !rechecked) recheck();
  }, [missing, rechecked]);

  if (missing && !rechecked)
    return (
      <div role="status" className="flex items-center gap-3" data-slot="terminal-rechecking">
        <Skeleton className="h-4 w-48" />
        <span className="sr-only">Looking for this terminal…</span>
      </div>
    );
  if (missing)
    return (
      <TerminalUnavailable
        environmentId={environmentId}
        reason={
          core
            ? "Terminal link is no longer valid: this terminal no longer exists."
            : "Terminal link is no longer valid: its core is no longer on this computer."
        }
      />
    );
  return (
    <SingleTerminalStage terminal={address}>
      <TerminalObserver
        // Reconnect after disconnect: change key to remount and reopen the terminal stream.
        key={`${recoveries}:${machineRecoveries}`}
        reference={reference}
        inboxEntry={disconnected ? undefined : paneEntry(inbox?.entries ?? [], reference)}
        title={terminal?.name || terminal?.title || address}
        coreName={directory.cores.length > 1 ? core?.name || undefined : undefined}
        visible={!coreLink.lost && !machineOffline}
        exited={terminal?.state === "finished"}
        targetLoss={targetLoss}
        recovered={machineRecoveries > 0}
        onFirstScreen={onFirstScreen}
        onConnectionEnd={onConnectionEnd}
        onViewers={onViewers}
      />
    </SingleTerminalStage>
  );
}

/** Invalid route params (e.g. too long): also provide a way back to the workbench. */
export function TerminalRouteError() {
  const { environmentId } = useWorkbench();
  return (
    <TerminalUnavailable environmentId={environmentId} reason="Terminal link is no longer valid." />
  );
}
