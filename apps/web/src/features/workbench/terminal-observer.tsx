import type {
  ControlHolder,
  InboxEntry,
  TerminalGrid,
  TerminalReference,
} from "@sigo/terminals/contract";
import { Link } from "@tanstack/react-router";
import { Search } from "lucide-react";
import { use, useEffect, useEffectEvent, useId, useRef, useState, type ReactNode } from "react";

import { Alert, AlertDescription, Button, Separator } from "../../ui/index.ts";
import { useEnvironmentRenewing } from "../environment/use-environment.ts";
import { useSeenAgent } from "../inbox/use-seen-agent.ts";
import { useAppearance, useResolvedTheme } from "../settings/appearance.ts";
import { terminalFontFamily, terminalLook } from "../settings/terminal-appearance.ts";
import { resolvePaneStreamScope } from "./connection-scopes.ts";
import { useCoreLink } from "./core-link.ts";
import {
  PaneControl,
  PaneGrid,
  PaneLostBar,
  PaneOtherInput,
  TakeoverBanner,
} from "./pane-chrome.tsx";
import { useShortcut, useShortcutHint } from "./shortcuts.ts";
import { TerminalHistoryBoundary } from "./terminal-history-boundary.tsx";
import { TerminalSearchBar } from "./terminal-search-bar.tsx";
import type {
  TakeoverNotice,
  TerminalChrome,
  ViewerConnection,
  ViewStatus,
} from "./terminal-session-types.ts";
import { useTerminalAppearance } from "./use-terminal-appearance.ts";
import { useTerminalClipboard } from "./use-terminal-clipboard.ts";
import { useTerminalConnection } from "./use-terminal-connection.ts";
import { useTerminalFocus } from "./use-terminal-focus.ts";
import { useTerminalKeyboardAccess } from "./use-terminal-keyboard-access.ts";
import { useTerminalSearch } from "./use-terminal-search.ts";
import { useTerminalViewport } from "./use-terminal-viewport.tsx";
import { WindowSceneRole } from "./window-scene.ts";
import { useComputerClient } from "./workbench-context.ts";
import { workbenchLink } from "./workbench-links.ts";
import type { PanePosition } from "./workspace-position.ts";

export type { TerminalChrome } from "./terminal-session-types.ts";

/** Failure scope for a single Machine target (SIGO-259): suspends only that target's Panes and preserves the last frame without triggering global loss. */
export interface TargetLoss {
  readonly scope: "machine_target";
  readonly name: string;
  readonly state: string;
  readonly since: number | null;
  readonly message: string;
  readonly allowRetry: boolean;
  readonly retrying?: boolean | undefined;
  readonly retry: () => void;
}

/**
 * Terminal observation Pane: connection and input flow through use-terminal-connection -> terminal-session.ts; this handles only React state, focus, and Pane chrome.
 * Shared by the standalone terminal page and layout Panes; when `frame` is provided, header size and control hints are delegated to the caller.
 */
export function TerminalObserver({
  reference,
  title,
  inboxEntry,
  coreName,
  onConnectionEnd,
  viewportKey,
  paneFontSize,
  frame,
  cardFocused,
  exited = false,
  pane,
  onViewers,
  visible: paneVisible = true,
  targetLoss,
  recovered = false,
  onFirstScreen,
}: {
  reference: TerminalReference;
  title: string;
  inboxEntry?: InboxEntry | undefined;
  /** Core display name under the terminal page heading; omitted when the Computer has only one core. UI never exposes coreId. */
  coreName?: string | undefined;
  onConnectionEnd: () => void;
  /** Layout Pane: scroll position is persisted locally under this key; omitted on the standalone terminal page. */
  viewportKey?: string;
  /** Per-Pane font size (from the Pane menu); falls back to appearance preferences when unset. */
  paneFontSize?: number | undefined;
  /** Layout Panes place size and control hints in their own header bar; when omitted (standalone terminal page), rendered on a row above the terminal. */
  frame?: (chrome: TerminalChrome, view: ReactNode) => ReactNode;
  /**
   * Whether the outer Pane card is focused (decision 0023): terminal background follows card surface so the whole card brightens on focus change.
   * Omitted on the standalone terminal page, which has no card.
   */
  cardFocused?: boolean;
  /**
   * Process exited (terminal ended in directory): stop connecting, keep the last frame visible when it exited, and omit control/disconnect notices;
   * the Pane provides the exit bar.
   */
  exited?: boolean;
  /** Focus requests route to the terminal by its Pane position in the shared layout. */
  pane?: PanePosition;
  /** Presence projection (SIGO-115): who else besides this client currently has this terminal open; reports empty on disconnect or unmount. */
  onViewers?: (viewers: readonly ControlHolder[]) => void;
  visible?: boolean;
  /** Single Machine target failure: suspend only this Pane and preserve its last frame without affecting local or other targets. */
  targetLoss?: TargetLoss | undefined;
  /** Reconnect attach triggered by single Machine target recovery: follows first-frame/control gating and takeover arbitration. */
  recovered?: boolean | undefined;
  /**
   * Staged off screen while the window waits for this terminal's first screen (SIGO-344): drawn and prepared at pane size without
   * being foreground-visible, then called once its first screen is complete at that size.
   */
  onFirstScreen?: (() => void) | undefined;
}) {
  const { environmentId, address } = reference;
  const client = useComputerClient(environmentId);
  const headingId = useId();
  const appearance = useAppearance();
  const fontSize = paneFontSize ?? appearance.terminalFontSize;
  const fontFamily = terminalFontFamily(appearance.terminalFont);
  const connection = useRef<ViewerConnection | null>(null);
  const [status, setStatus] = useState<ViewStatus>("connecting");
  const [attempt, setAttempt] = useState(0);
  const [recoveryGated, setRecoveryGated] = useState(false);
  // Actual core cols/rows: from terminal stream resize events, never estimated from local canvas.
  const [grid, setGrid] = useState<TerminalGrid>();
  const [operationError, setOperationError] = useState("");
  const [imageError, setImageError] = useState("");
  // Another device just typed: header shows "<device> just typed", and a takeover banner appears if this device previously held control. Dismissed after 10s or on local input.
  const [notice, setNotice] = useState<TakeoverNotice>();
  // Local core disconnected: keep last frame visible (dimmed by the workbench) and suppress this Pane's disconnect notice. Parent swaps key on recovery to remount and reconnect.
  const coreLink = useCoreLink();

  const reportViewers = useEffectEvent((viewers: readonly ControlHolder[]) => onViewers?.(viewers));

  // Viewport is hidden before the screen appears (cannot receive focus), so defer focus fulfillment until viewing starts.
  const windowRole = use(WindowSceneRole);
  const staged = onFirstScreen !== undefined;
  const visible = paneVisible && windowRole === "active" && !staged;
  // Old scene still shown while opening a remote target (source), or a staged page: draw as usual, but not foreground-visible; hidden Computers/cores mount without drawing like hidden Tabs.
  const preparing = paneVisible && (windowRole === "source" || staged);
  // Backing core or Machine target lost (SIGO-257/259): pause input and keep the last frame visible.
  const pausedByLoss = coreLink.lost || Boolean(targetLoss);
  const viewing = status === "viewing";
  useSeenAgent(inboxEntry, viewing && visible && !preparing && !coreLink.computer && !targetLoss);
  const actionTarget = JSON.stringify([environmentId, reference.coreId, address, viewportKey]);
  const activeTerminal = viewing && visible && !exited && !targetLoss && (cardFocused ?? true);
  const {
    host,
    viewport,
    attach,
    controls: viewportControls,
    atHistoryTop,
    historyTrimmed,
  } = useTerminalViewport(activeTerminal, actionTarget);
  const keyboard = useTerminalKeyboardAccess(
    connection,
    viewport,
    visible && !exited && !targetLoss,
    viewing,
  );
  const search = useTerminalSearch({
    target: actionTarget,
    active: activeTerminal,
    focusOutput: keyboard.focusOutput,
  });
  const searchHint = useShortcutHint("terminal-search", keyboard.desktop);
  const attachClipboard = useTerminalClipboard(connection, viewport, {
    target: actionTarget,
    active: activeTerminal,
    inputEnabled: keyboard.enabled,
    report: setOperationError,
    reportImage: setImageError,
  });
  const attachViewport = useEffectEvent<typeof attach>((view, historyRows, ownsGrid) => {
    view.setInputEnabled(keyboard.enabled);
    const detachViewport = attach(view, historyRows, ownsGrid);
    const detachClipboard = attachClipboard(view);
    const detachSearch = search.attach(view);
    return {
      rememberReflow: (cols) => detachViewport?.rememberReflow(cols),
      historySynced: () => detachViewport?.historySynced(),
      commitGrid(original) {
        detachViewport?.commitGrid(original);
      },
      reveal: () => detachViewport?.reveal(),
      dispose() {
        detachSearch();
        detachClipboard();
        detachViewport?.dispose();
      },
    };
  });
  const { focusHandlers, focusRequested } = useTerminalFocus({
    enterInput: keyboard.enter,
    reference,
    viewportKey,
    viewport,
    pane,
    viewing,
    visible: visible && !preparing,
  });

  const session = useTerminalConnection({
    preparing,
    onFirstScreen,
    client,
    reference,
    host,
    viewport,
    connection,
    visible,
    coreLost: pausedByLoss,
    recovery: coreLink.recoveries > 0 || recovered || attempt > 0,
    fontSize,
    fontFamily,
    exited,
    attempt,
    setAttempt,
    setStatus,
    setGrid,
    setError: setOperationError,
    setNotice,
    setRecoveryGated,
    reportViewers,
    onFrame: coreLink.reportFrame,
    attachViewport,
    onConnectionEnd,
  });
  useShortcut("redraw-terminal", () => (session.current?.redraw() ? undefined : false), {
    registered: activeTerminal,
    availableNow: () => session.current?.canRedraw() ?? false,
    target: actionTarget,
    unavailableReason: "Type in this terminal first to take control before redrawing.",
  });

  // When the Environment is renewing (reconnecting via Relay after stream drop), queue "reconnect terminal" until renewal finishes:
  // otherwise the attempt still carries the expired session and is guaranteed to fail on the first try (SIGO-97 B12).
  const renewing = useEnvironmentRenewing();
  const [retryQueued, setRetryQueued] = useState(false);
  if (retryQueued && !renewing) {
    setRetryQueued(false);
    setAttempt(attempt + 1);
  }

  function retry() {
    setStatus("connecting");
    if (renewing) setRetryQueued(true);
    else setAttempt((value) => value + 1);
  }

  const look = terminalLook(appearance, useResolvedTheme());
  useTerminalAppearance({
    session,
    connection,
    viewport,
    visible: visible || preparing,
    fontSize,
    fontFamily,
    cardFocused,
    look,
    retry,
  });

  // Remote Computer lost, single Machine target offline/identity mismatch, or single Pane stream drop: keep the last frame and mark scope only on affected Panes without involving others.
  // While a remote Computer is offline, the data channel reattaches with backoff and keeps status unchanged (ADR-0028), so check Computer loss rather than stream status.
  const computer = coreLink.computer;
  const machineLostFrame = Boolean(targetLoss) && !exited;
  const computerLostFrame = Boolean(computer) && status !== "unavailable";
  const lostFrame = machineLostFrame || computerLostFrame;
  const paneScope = resolvePaneStreamScope({ status, pausedByLoss, exited });
  // Another device just typed: dismiss banner after 10s; typing locally also clears it immediately.
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(undefined), 10_000);
    return () => clearTimeout(timer);
  }, [notice]);
  const banner = notice?.banner && !exited && !lostFrame && (
    <TakeoverBanner holder={notice.holder} />
  );
  const chrome: TerminalChrome = {
    grid: grid && <PaneGrid grid={grid} hidden={Boolean(frame)} />,
    banner,
    footer:
      machineLostFrame && targetLoss ? (
        <PaneLostBar
          computer={targetLoss.name}
          since={targetLoss.since ?? 0}
          retrying={Boolean(targetLoss.retrying)}
          onRetry={targetLoss.retry}
          message={targetLoss.message}
          allowRetry={targetLoss.allowRetry}
          scope={targetLoss.scope}
          target={targetLoss.name}
          state={targetLoss.state}
        />
      ) : (
        computerLostFrame &&
        computer && (
          <PaneLostBar
            computer={computer.name}
            since={computer.since}
            retrying={computer.retrying}
            onRetry={computer.retry}
            scope={computer.scope}
            state={computer.state}
            message={computer.message}
          />
        )
      ),
    control: !exited && !lostFrame && (
      <PaneControl connection={status} otherInput={frame ? undefined : notice} onRetry={retry} />
    ),
    otherInput:
      !exited && !lostFrame && status === "viewing" && notice ? (
        <PaneOtherInput holder={notice.holder} />
      ) : undefined,
  };

  const view = (
    <section
      className="terminal-view"
      data-focus-requested={focusRequested ? "true" : undefined}
      {...(viewportKey ? { "aria-label": title } : { "aria-labelledby": headingId })}
      {...focusHandlers}
    >
      {!viewportKey && (
        <>
          <Link {...workbenchLink(environmentId)}>All terminals</Link>
          <h1 id={headingId}>{title}</h1>
          <div className="core flex items-center gap-2">
            <code>{address}</code>
            {coreName && (
              <>
                <Separator orientation="vertical" className="h-3!" />
                <span>{coreName}</span>
              </>
            )}
          </div>
        </>
      )}
      {!frame && (
        <div className="terminal-control">
          {chrome.control}
          {chrome.grid}
        </div>
      )}
      {!frame && banner}
      {exited && status === "connecting" && (
        <p role="status" className="text-label text-fg-subtle">
          Process exited before opening; no saved view is available.
        </p>
      )}
      {status === "unavailable" && !pausedByLoss && !exited && (
        <Alert variant="destructive">
          <AlertDescription>Terminal link is no longer valid.</AlertDescription>
        </Alert>
      )}
      {status === "closed" && !pausedByLoss && !exited && (
        <Alert
          variant="destructive"
          data-slot="pane-stream-lost"
          data-scope="pane_stream"
          data-state={paneScope}
        >
          <AlertDescription>Terminal connection closed.</AlertDescription>
        </Alert>
      )}
      {status === "error" && !pausedByLoss && !exited && (
        <Alert
          variant="destructive"
          data-slot="pane-stream-lost"
          data-scope="pane_stream"
          data-state={paneScope}
        >
          <AlertDescription>
            Could not open this terminal. Make sure the computer is online and try again.
          </AlertDescription>
        </Alert>
      )}
      {(imageError || operationError) && (
        <Alert
          dismissLabel="Dismiss notice"
          onDismiss={() => (imageError ? setImageError("") : setOperationError(""))}
        >
          <AlertDescription>{imageError || operationError}</AlertDescription>
        </Alert>
      )}
      <div className="terminal-presentation">
        <div
          ref={viewport}
          inert={windowRole === "source"}
          className="terminal-viewport focus-visible:ring-2 focus-visible:ring-line-focus focus-visible:ring-inset"
          data-scene-address={address}
          data-scene-look={look}
          data-scene-font-size={fontSize}
          data-scene-font-family={fontFamily}
          data-lost={lostFrame || paneScope === "disconnected" || undefined}
          data-pane-scope={paneScope}
          data-recovery-gated={recoveryGated || undefined}
          data-terminal-input-active={keyboard.inputActive || undefined}
          role="region"
          aria-label="Terminal screen"
          tabIndex={0}
          {...keyboard.viewportHandlers}
          onClick={(event) => {
            // Fitted canvas may be smaller than the viewport. Clicking blank space also enters terminal input while keyboard focus on the viewport still allows scrolling back.
            const target = event.target;
            if (
              event.detail > 0 &&
              document.activeElement === event.currentTarget &&
              target instanceof Element &&
              !target.closest("[data-terminal-view]")
            )
              keyboard.enter();
          }}
        >
          {/* Cmd/Ctrl+click on links is handled by the view: it only opens allowlisted protocols without opener (story 25). */}
          <div className="terminal-scroll-content">
            <div className="terminal-scroll-anchor">
              <div ref={host} className="terminal-canvas-host" />
            </div>
          </div>
        </div>
        {viewing && visible && !exited && (
          <TerminalHistoryBoundary atTop={atHistoryTop} trimmed={historyTrimmed} />
        )}
        {activeTerminal && !search.opened && (
          <Button
            type="button"
            size="small"
            iconOnly
            className="absolute top-2 right-2 z-10"
            aria-label="Search current terminal"
            title={
              searchHint ? `Search current terminal (${searchHint})` : "Search current terminal"
            }
            onClick={search.open}
          >
            <Search aria-hidden="true" />
          </Button>
        )}
        {search.opened && (
          <TerminalSearchBar
            available={search.available}
            query={search.query}
            caseSensitive={search.caseSensitive}
            canStep={search.canStep}
            result={search.result}
            close={search.close}
            changeCase={search.changeCase}
            search={search.search}
            setQuery={search.setQuery}
            step={search.step}
            retryPage={search.retryPage}
          />
        )}
        {viewportControls}
      </div>
      {!frame && chrome.footer}
    </section>
  );
  return frame ? frame(chrome, view) : view;
}
