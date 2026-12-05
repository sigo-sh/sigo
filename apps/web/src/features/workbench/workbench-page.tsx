import type { ControlHolder, TerminalDirectory, TerminalReference } from "@sigo/terminals/contract";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Outlet, useMatch, useRouter } from "@tanstack/react-router";
import {
  use,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import {
  Alert,
  AlertDescription,
  Button,
  buttonVariants,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  cn,
  Skeleton,
} from "../../ui/index.ts";
import { BotChatView } from "../bots/bot-chat-view.tsx";
import { BOT_ROUTE, botFromParams } from "../bots/bot-links.ts";
import { useCloudUsage } from "../cloud/cloud-api.ts";
import { DesktopCoreLost, DesktopCoreLostFooter } from "../desktop/desktop-core-lost.tsx";
import { DesktopWelcome } from "../desktop/desktop-welcome.tsx";
import { useCompanionPresence } from "../desktop/use-companion-restarts.ts";
import { useDesktopEnvironments } from "../desktop/use-desktop.ts";
import { ApprovalRequests, WaitingForApproval } from "../devices/approval-views.tsx";
import { useDeviceNoticeCount } from "../devices/desktop-devices.tsx";
import { NewDeviceNotices } from "../devices/device-views.tsx";
import { useDeviceActions, useNewDevices } from "../devices/use-devices.ts";
import { devInstance } from "../environment/dev-instance.ts";
import { browserDeviceLabel } from "../environment/device-label.ts";
import { computerClient, environmentKey } from "../environment/environment-api.ts";
import { remoteRefusal, type RemoteRefusal } from "../environment/remote-access.ts";
import {
  environmentQuery,
  useEnvironmentActions,
  useEnvironmentQuery,
} from "../environment/use-environment.ts";
import { useOnboarding } from "../environment/use-local-environment.ts";
import { StandaloneNewTerminal } from "../terminals/standalone-new-terminal.tsx";
import { TERMINAL_ROUTE, terminalFromParams } from "../terminals/terminal-links.ts";
import { TerminalView, TerminalPageHostContext } from "../terminals/terminal-page.tsx";
import { computerSpaces } from "./computer-spaces.ts";
import { RemoteCoreLostBanner, TransportLostBanner } from "./connection-banners.tsx";
import { resolveConnectionScopes } from "./connection-scopes.ts";
import { CoreLinkContext, useComputerLoss, useCoreReconnect } from "./core-link.ts";
import { DeskShell } from "./desk-shell.tsx";
import { clearFocusedTerminal, publishFocusedTerminal } from "./focused-terminal.ts";
import { layoutQuery } from "./layout-api.ts";
import { layoutReadable } from "./layout-status.ts";
import { useShortcut } from "./shortcuts.ts";
import {
  defaultSpaceSelection,
  resolveSpaceSelection,
  type SpaceSelection,
} from "./space-selection.ts";
import { viewerNames } from "./viewer-presence.ts";
import {
  focusScene,
  sceneLocation,
  useWindowScene,
  WindowSceneRole,
  type WindowSceneRequest,
  type WindowSceneTarget,
} from "./window-scene.ts";
import { CollapsedTabLeading, useSidebarCollapsed } from "./workbench-chrome.tsx";
import { WorkbenchContext, computerWorkbench, useWorkbench } from "./workbench-context.ts";
import { workbenchLink, workbenchSearchSchema, type WorkbenchSearch } from "./workbench-links.ts";
import { WorkbenchSidebar } from "./workbench-sidebar.tsx";
import { WorkbenchTabStatus } from "./workbench-status.tsx";
import { Workspace, WorkbenchLayer } from "./workspace-layout.tsx";

const REFUSALS: Record<RemoteRefusal, string> = {
  not_in_account: "This computer is not in your account, or it was unlinked. Check My computers.",
  grant_rejected: "This computer did not accept this connection credential. Please try again.",
  device_revoked:
    "This browser's access was revoked on this computer. If this was a mistake, run sigo devices restore on the computer and reconnect.",
  approval_denied:
    "This computer denied this browser's access request. If that wasn't you, check whether your account was compromised.",
};

/**
 * Resolve the URL-selected Space against the directory and selected core layout (`resolveSpaceSelection`) so sidebar and main area share the same result.
 * Treat references to missing cores or Spaces as unselected and replace invalid search params without adding a history entry.
 */
function useSelectedSpace(
  requested: SpaceSelection | undefined,
  directory: TerminalDirectory | undefined,
  computerOnline: boolean,
) {
  const { client } = useWorkbench();
  const core = requested && directory?.cores.find((core) => core.coreId === requested.coreId);
  const coreId = core ? core.coreId : "";
  // Shares the same layout query cache as the sidebar Spaces section; avoid concluding while refetching so newly created Spaces are not treated as invalid before cache writeback.
  // Do not poll when the computer or machine target is offline; core/status updates re-enable it on recovery (SIGO-195 review A5).
  const layout = useQuery(
    layoutQuery(
      coreId ? client : undefined,
      coreId,
      computerOnline && layoutReadable("online", core?.machine),
    ),
  );
  const settled = layout.isSuccess && !layout.isFetching;
  const spaceIds = settled ? (layout.data.value?.spaces ?? []).map(({ id }) => id) : undefined;
  return {
    ...resolveSpaceSelection(requested, directory, spaceIds),
    layoutKnown: settled || layout.isError,
  };
}

/**
 * Workbench outer frame: sidebar, shortcuts, and sidebar collapsed state. Switching computers (Inbox, Cmd+K, Cmd+J, history back/forward)
 * keeps the frame mounted so sidebar section collapse, Inbox focus, and per-computer Inbox streams persist; the main area mounts one layer per computer so connection states stay isolated.
 * Environment queries are keyed by environment identity, so the frame and main area read the same directory.
 */
interface WorkbenchPageProps {
  search: WorkbenchSearch;
  initial: WindowSceneTarget | undefined;
}

/** URL Space is invalid (deleted or core gone): replace with a computer-only URL without adding a history entry. */
function useInvalidSpaceRedirect(
  environmentId: string,
  requested: string | undefined,
  invalid: boolean,
) {
  const router = useRouter();
  useLayoutEffect(() => {
    if (!invalid) return;
    const link = workbenchLink(environmentId);
    const location = router.parseLocation(router.history.location);
    if (location.pathname !== router.buildLocation(link).pathname) return;
    if (workbenchSearchSchema.parse(location.search).space !== requested) return;
    void router.navigate({ ...link, replace: true });
  }, [router, environmentId, requested, invalid]);
}

function WorkbenchFrame({ search, initial }: WorkbenchPageProps) {
  const { host, client, local, localEnvironmentId, environmentId } = useWorkbench();
  const desktop = host;
  const current = useCurrentTerminal();
  const currentBot = useCurrentBot();
  const cloudUsage = useCloudUsage();
  const currentCloudEnv = cloudUsage.data?.environments.find(
    (env) => env.environmentId === environmentId,
  );
  // Zero-wake rule (ADR-0030): browsing a Bot on a Hibernated or quota-exhausted Cloud environment must not open a live Relay stream.
  const avoidWakeFrame =
    currentBot.page &&
    currentCloudEnv !== undefined &&
    (currentCloudEnv.state !== "running" || Boolean(cloudUsage.data?.exhausted));
  const environment = useEnvironmentQuery("terminals", !avoidWakeFrame);
  const { collapsed: sidebarCollapsed, toggle: toggleSidebar } = useSidebarCollapsed();
  useShortcut("toggle-sidebar", toggleSidebar, { sidebarCollapsed });
  const windowScene = useWindowScene();
  const state = useSyncExternalStore(windowScene.subscribe, windowScene.snapshot);
  const request = state.request;
  const workbench = useWorkbench();
  // Environment query retains prior data when the computer is unreachable (disconnect or local core lost), so "had directory" matches what the main area shows.
  const data = environment.data;
  const directory = data?.kind === "directory" ? data.directory : undefined;
  const companionPresence = useCompanionPresence();
  const frameScopes = resolveConnectionScopes({
    local,
    desktop,
    companionServing: companionPresence.serving,
    transportScope: environment.transportScope,
    coreUnavailable: environment.coreUnavailable,
    directory,
  });
  const directoryOffline =
    frameScopes.transportLost || frameScopes.localCoreLost || frameScopes.remoteCoreLost;
  const requestedSpace =
    !current.page && !currentBot.page && search.space && search.core
      ? { coreId: search.core, spaceId: search.space }
      : undefined;
  const resolved = useSelectedSpace(requestedSpace, directory, !directoryOffline);
  // Compute the default Space once when none is in the URL so sidebar highlight and main area show the same grouped Space (SIGO-195 review A7).
  const defaultLayouts = useQueries({
    queries: (directory?.cores ?? []).map((core) =>
      layoutQuery(client, core.coreId, !directoryOffline && layoutReadable("online", core.machine)),
    ),
  });
  const defaultSpace = defaultSpaceSelection(
    computerSpaces(
      directory?.cores ?? [],
      defaultLayouts.map(({ data: layout }) => layout),
    ),
    directory?.cores[0]?.coreId,
  );
  const selectedSpace = resolved.space ?? defaultSpace;
  useInvalidSpaceRedirect(
    environmentId,
    requestedSpace?.spaceId,
    resolved.invalid && state.phase === "idle",
  );
  // Direct-entry targets in a new window (shared links or modified-click tabs) also go through window handoff once: focus the target terminal and select the linked tab.
  const entered = useRef(false);
  const cache = useQueryClient();
  const initialCore =
    initial && directory?.cores.find((core) => core.coreId === sceneLocation(initial).coreId);
  const initialLive =
    initial?.kind === "terminal"
      ? initialCore?.terminals.some(
          (terminal) =>
            terminal.address === initial.reference.address && terminal.state !== "finished",
        )
      : initial?.kind === "workspace" &&
        requestedSpace?.spaceId === initial.spaceId &&
        requestedSpace.coreId === initial.coreId &&
        !!initialCore &&
        resolved.layoutKnown &&
        !resolved.invalid;
  useLayoutEffect(() => {
    if (!initial || !initialLive || entered.current || state.phase !== "idle") return;
    // Modified-click tabs may open in the background: wait until the page is visible before moving focus.
    function start() {
      if (!initial || document.hidden || entered.current) return;
      entered.current = true;
      const target = initial;
      void windowScene.open({
        resolve(signal, retry) {
          if (!retry) return target;
          return cache.fetchQuery(environmentQuery(client, host, "terminals")).then(() => {
            signal.throwIfAborted();
            return target;
          });
        },
        navigate: async () => {},
      });
    }
    start();
    document.addEventListener("visibilitychange", start);
    return () => document.removeEventListener("visibilitychange", start);
  }, [initial, initialLive, state.phase, windowScene, client, cache, host]);
  // Which computer is presented in place (selection store), falling back to the URL. Subscribe only to environmentId so switching Spaces or tabs does not rerender the frame.
  const { selection } = windowScene;
  const chosenEnvironment = useSyncExternalStore(
    selection.subscribe,
    () => selection.choice()?.environmentId,
  );
  const shownEnvironmentId = chosenEnvironment ?? environmentId;
  // Workspace or terminal page target currently opening and waiting for the target computer to mount (first open of another computer).
  const openingEnvironment =
    state.phase !== "idle" && request?.target
      ? sceneLocation(request.target).environmentId
      : undefined;
  // Remote terminal page staged off screen until its first screen arrives (SIGO-344).
  const staged =
    state.phase === "opening" && request?.waiting && request.target?.kind === "terminal"
      ? request
      : undefined;
  // Keep main-area layers mounted (ADR-0028): visited computers stay mounted for in-place return, while remote traffic is governed by the mount policy.
  const [mounted, setMounted] = useState<readonly string[]>(() => [environmentId]);
  const wanted = [environmentId, shownEnvironmentId, openingEnvironment].filter(
    (id): id is string => !!id && !mounted.includes(id),
  );
  if (wanted.length > 0) setMounted([...mounted, ...new Set(wanted)]);
  const isTrusted = data?.kind === "directory" || data?.kind === "devices";
  // Trusted devices (via Relay) see new-device notices across workbench pages; Local owner and desktop skip device proof and do not read this.
  const newDevices = useNewDevices(isTrusted && client.target.via === "relay");
  // Local owner (desktop and local browser) handles new devices and approval requests in Settings -> Account and devices, badged on the account entry.
  const deviceNotices = useDeviceNoticeCount();
  // Footer entries and badge: count trusted-device notices for Relay-opened computers and local notices otherwise; Add phone requires a local environment connection.
  const webNoticeCount = newDevices.data
    ? newDevices.data.approvals.length + newDevices.data.devices.length
    : 0;
  // Main board: once trusted, show the Inbox and Spaces sidebar on the left (on both directory and terminal pages).
  // Keep sidebar and footer on desktop even when the local core or main computer is unreachable so Account, Settings, and other computers remain accessible.
  const sidebar = (directory || desktop || currentBot.page) && (
    <WorkbenchSidebar
      directory={directory}
      directoryError={directoryOffline}
      current={current.reference}
      sidebarCollapsed={sidebarCollapsed}
      selectedSpace={
        !current.page && !currentBot.page && selectedSpace
          ? { ...selectedSpace, environmentId }
          : undefined
      }
      selectedBotId={currentBot.page ? currentBot.botId : undefined}
      chrome={{
        noticeCount: client.target.via === "relay" ? webNoticeCount : deviceNotices,
        addPhone: localEnvironmentId !== undefined,
      }}
      onCollapse={toggleSidebar}
    />
  );
  // When the sidebar is collapsed (or still expanding out of collapsed), render the expand button at the far left of the tab bar (plus a palette fallback on Web where Cmd+K is browser-reserved).
  const leading = <CollapsedTabLeading onExpand={toggleSidebar} showPalette={!desktop} />;
  // Render the same outer wrapper with or without a sidebar so the main area keeps its tree position and does not remount when the sidebar appears.
  return (
    <DeskShell sidebar={sidebar} sidebarCollapsed={sidebarCollapsed} dimMain={frameScopes.dimMain}>
      {mounted.map((id) => {
        const client = computerClient(workbench, id);
        const front = id === shownEnvironmentId;
        return (
          <WorkbenchContext
            key={environmentKey(client.target)}
            value={computerWorkbench(workbench, id)}
          >
            <ComputerSlot
              request={
                request?.target && sceneLocation(request.target).environmentId === id
                  ? request
                  : undefined
              }
              // Derive from subscribed state (do not call blocksInput()): React Compiler caches method calls on a stable
              // object reference, which would leave the source scene stuck in "source" after failure (blocking input and focus).
              role={front ? (state.phase === "opening" ? "source" : "active") : "hidden"}
              staged={
                staged?.target?.kind === "terminal" && staged.target.reference.environmentId === id
                  ? { request: staged, reference: staged.target.reference }
                  : undefined
              }
              sidebar={Boolean(sidebar)}
              sidebarCollapsed={sidebarCollapsed}
              routed={id === environmentId}
              terminal={id === environmentId ? current : NO_TERMINAL}
              bot={id === environmentId ? currentBot : NO_BOT}
              selectedSpace={id === environmentId ? selectedSpace : undefined}
              leading={front ? leading : null}
            />
          </WorkbenchContext>
        );
      })}
      {state.phase === "opening" && (
        <div
          className="fixed right-3 bottom-1 z-10 bg-surface-ground px-2 text-label text-fg"
          role="status"
        >
          Opening…
        </div>
      )}
      {state.phase === "failed" && request && (
        <div
          className="fixed right-3 bottom-1 z-10 bg-surface-ground px-2 text-label text-fg"
          role="alert"
        >
          {state.error}{" "}
          <Button type="button" size="small" onClick={() => void windowScene.open(request.intent)}>
            Retry
          </Button>
        </div>
      )}
    </DeskShell>
  );
}

type CurrentTerminal = ReturnType<typeof useCurrentTerminal>;
const NO_TERMINAL: CurrentTerminal = { page: false, reference: undefined };
type CurrentBot = ReturnType<typeof useCurrentBot>;
const NO_BOT: CurrentBot = { page: false, environmentId: undefined, botId: undefined };

/** Remote terminal page drawn off screen while the window waits for its first screen (SIGO-344). */
interface StagedPage {
  readonly request: WindowSceneRequest;
  readonly reference: TerminalReference;
}

function pageKey({ environmentId, coreId, address }: TerminalReference) {
  return JSON.stringify([environmentId, coreId, address]);
}

/** Terminal opened by the URL (nested terminal route); `page` is false outside terminal pages. */
function useCurrentTerminal() {
  const terminalMatch = useMatch({ from: TERMINAL_ROUTE, shouldThrow: false });
  return {
    page: terminalMatch !== undefined,
    reference: terminalMatch ? terminalFromParams(terminalMatch.params) : undefined,
  };
}

/** Bot conversation opened by the URL (nested Bot route); `page` is false outside Bot pages. */
function useCurrentBot() {
  const botMatch = useMatch({ from: BOT_ROUTE, shouldThrow: false });
  const parsed = botMatch ? botFromParams(botMatch.params) : undefined;
  return {
    page: botMatch !== undefined,
    environmentId: parsed?.environmentId,
    botId: parsed?.botId,
  };
}

/** Main-area layer for one computer. The active layer sits in front while background layers stay mounted (ADR-0028) for in-place foregrounding. */
function ComputerSlot({
  request,
  role,
  staged,
  sidebar,
  sidebarCollapsed,
  routed,
  terminal,
  bot,
  selectedSpace,
  leading,
}: {
  /** Open intent targeting this computer: fail here if this computer refuses or is unreachable. */
  request: WindowSceneRequest | undefined;
  role: "source" | "active" | "hidden";
  /** Terminal page on this computer being staged for the current open intent. */
  staged: StagedPage | undefined;
  sidebar: boolean;
  sidebarCollapsed: boolean;
  /** Whether the URL currently points to this computer. */
  routed: boolean;
  terminal: CurrentTerminal;
  bot: CurrentBot;
  selectedSpace: SpaceSelection | undefined;
  leading: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const scene = useWindowScene();
  const { client, environmentId: slotEnvId } = useWorkbench();
  const cloudUsage = useCloudUsage();
  const slotCloudEnv = cloudUsage.data?.environments.find((env) => env.environmentId === slotEnvId);
  const avoidWakeSlot =
    bot.page &&
    slotCloudEnv !== undefined &&
    (slotCloudEnv.state !== "running" || Boolean(cloudUsage.data?.exhausted));
  const environment = useEnvironmentQuery("terminals", !avoidWakeSlot);
  const trusted = environment.data?.kind === "directory" || environment.data?.kind === "devices";
  const newDevices = useNewDevices(trusted && client.target.via === "relay");
  const refused = Boolean(environment.data && !trusted);
  const directory = environment.data?.kind === "directory" ? environment.data.directory : undefined;
  const missingCore =
    !!request?.target &&
    !!directory &&
    !directory.cores.some((core) => core.coreId === sceneLocation(request.target!).coreId);
  useLayoutEffect(() => {
    if (!request || !scene.isCurrent(request)) return;
    if (refused || (environment.isError && !environment.isFetching))
      scene.fail(
        request,
        refused
          ? "Lost access to the target computer."
          : "Could not reach the target computer. Please try again.",
      );
    else if (missingCore && !environment.isFetching)
      scene.fail(request, "Target core is offline. Please try again.");
  }, [request, refused, missingCore, environment.isError, environment.isFetching, scene]);
  // Return focus to this layer's terminal when an open elsewhere is cancelled or fails.
  const lastRole = useRef(role);
  useLayoutEffect(() => {
    if (lastRole.current === "source" && role === "active" && root.current)
      focusScene(root.current);
    lastRole.current = role;
  }, [role]);
  return (
    <WindowSceneRole value={role}>
      <div
        ref={root}
        className="window-scene-slot"
        data-scene-role={role}
        data-scene-handoff={!!request || undefined}
        inert={role === "hidden"}
        aria-hidden={role === "hidden" || undefined}
      >
        <ComputerMain
          environment={environment}
          staged={staged}
          sidebar={sidebar}
          sidebarCollapsed={sidebarCollapsed}
          routed={routed}
          terminal={terminal}
          bot={bot}
          selectedSpace={selectedSpace}
          newDevices={newDevices}
          leading={leading}
        />
      </div>
    </WindowSceneRole>
  );
}

/** Main area for one computer: owns connection, authorization, disconnect, and reconnect state, remounted by key per computer. */
function ComputerMain({
  environment,
  staged,
  sidebar: hasSidebar,
  sidebarCollapsed,
  routed,
  terminal,
  bot,
  selectedSpace,
  newDevices,
  leading,
}: {
  environment: ReturnType<typeof useEnvironmentQuery>;
  /** Terminal page staged off screen for the current open intent (SIGO-344). */
  staged: StagedPage | undefined;
  /** Whether the outer frame renders a sidebar: with a sidebar, the main area splits into tab bar, pane stage, and status bar per the Main board. */
  sidebar: boolean;
  sidebarCollapsed: boolean;
  /** Whether the URL points to this computer. */
  routed: boolean;
  /** Standalone terminal opened by the URL (only for the routed computer). */
  terminal: CurrentTerminal;
  /** Bot conversation opened by the URL (only for the routed computer). */
  bot: CurrentBot;
  selectedSpace: { coreId: string; spaceId: string } | undefined;
  newDevices: ReturnType<typeof useNewDevices>;
  /** Leftmost slot of the tab bar (expand button when the sidebar is collapsed). */
  leading: ReactNode;
}) {
  const { host, environmentId, local, localEnvironmentId, client } = useWorkbench();
  const desktop = host;
  const { authorize, logout } = useEnvironmentActions("terminals");
  const { confirm, revoke, approve, deny } = useDeviceActions();
  // In-workbench navigation (Inbox, Cmd+J, sidebar Spaces) updates the URL via router without full reload: selected Space lives in search,
  // and standalone terminals live on the nested child route (`/terminals/$coreId/$terminalId`) rendered by Outlet below.
  // Yield the standalone terminal page to the workspace immediately on in-place presentation (URL catches up right after).
  const scene = useWindowScene();
  const { selection } = scene;
  const chosenHere = useSyncExternalStore(
    selection.subscribe,
    () => selection.choice()?.environmentId === environmentId,
  );
  const terminalPage = routed && terminal.page && !chosenHere;
  const botPage = routed && bot.page && !chosenHere;
  // Navigating to a Bot conversation route (via sidebar Link, NewBotDialog, Cmd+K, or Back/Forward)
  // yields any prior in-place workspace selection to the URL.
  useLayoutEffect(() => {
    if (routed && bot.page && !selection.navigating) selection.clear();
  }, [routed, bot.page, bot.botId, selection]);
  const current = terminalPage ? terminal.reference : undefined;
  // Presence projection for a standalone terminal page (SIGO-115): shows "iPhone is observing" on the right of the tab bar.
  const [pageViewers, setPageViewers] = useState<readonly ControlHolder[]>([]);
  // Keep open views across terminal disconnects so the screen stays put while the access session recovers.
  // Also retain the last directory on desktop when local core is unreachable: dim the workbench in place under a banner (DeskStateCoreLost).
  // On Web when a remote computer is unreachable after a prior directory load: keep the workbench in place with panes dimmed on their last frame and disconnect duration at the bottom (DeskStatePanes).
  // Apply the same handling when desktop views another computer on the account (SIGO-112): that computer disconnecting is not local core loss.
  const companionPresence = useCompanionPresence();
  const existingDirectory =
    environment.data?.kind === "directory" ? environment.data.directory : undefined;
  const scopes = resolveConnectionScopes({
    local,
    desktop,
    companionServing: companionPresence.serving,
    transportScope: environment.transportScope,
    coreUnavailable: environment.coreUnavailable,
    directory: existingDirectory,
  });
  const remoteComputer = !local;
  const computer = useComputerLoss(
    remoteComputer &&
      (scopes.transport === "relay_disconnected" || scopes.remoteCoreLost) &&
      environment.data?.kind === "directory",
    environment.disconnectedAt || environment.errorUpdatedAt,
  );
  const localCore = local;
  const desktopComputer = desktop && !local;
  const result =
    !environment.isError || terminalPage || localCore || computer.lost || scopes.remoteCoreLost
      ? environment.data
      : undefined;
  const coreLost = scopes.localCoreLost;
  const remoteCoreLost = scopes.remoteCoreLost;
  const anyCoreLost = coreLost || remoteCoreLost;
  const lastFrameAtRef = useRef<number | null>(null);
  const [lostFrameAt, setLostFrameAt] = useState<number | null>(null);
  const directorySyncedAt =
    result?.kind === "directory" ? (result.directory.coreStatus?.lastSyncedAt ?? null) : null;
  useEffect(() => {
    if (anyCoreLost) {
      setLostFrameAt(
        lastFrameAtRef.current ?? directorySyncedAt ?? (environment.dataUpdatedAt || null),
      );
    } else {
      setLostFrameAt(null);
    }
  }, [anyCoreLost, directorySyncedAt, environment.dataUpdatedAt]);
  function reportFrame(at: number) {
    lastFrameAtRef.current = at;
  }
  // When desktop views another computer, show its name from Account "My computers" (matching the sidebar group header) in the disconnect bar rather than its reported hostname.
  const listed = useDesktopEnvironments(desktopComputer).data?.environments;
  const listedName = listed?.find(({ id }) => id === environmentId)?.name;
  const activeCoreStatus = result?.kind === "directory" ? result.directory.coreStatus : undefined;
  const reconnect = useCoreReconnect({
    lost: anyCoreLost,
    coreStatus: activeCoreStatus,
    fallbackAttempt: environment.retryAttempt,
    fallbackNextRetryAt: environment.nextRetryAt,
    onRetry: environment.refetch,
  });
  // Terminal data channels run through Companion (ADR-0028): when Companion restarts, local panes (desktop and local browser) increment recoveries to reattach.
  // A remote computer's dropped transport is not counted: its data channels remount themselves and keep the old screen meanwhile,
  // whereas rotating the Pane key would throw that screen away (SIGO-354).
  const recoveries = reconnect.snapshot.recoveries + (localCore ? companionPresence.restarts : 0);
  const isTrusted = result?.kind === "directory" || result?.kind === "devices";
  const refusal = authorize.isError ? remoteRefusal(authorize.error) : undefined;

  // Standalone terminal pages also count as the focused terminal (SIGO-197): pressing "+" after opening via Inbox or Cmd+K inherits its actual cwd.
  const pageTerminal =
    result?.kind === "directory" && current
      ? result.directory.cores
          .find(({ coreId }) => coreId === current.coreId)
          ?.terminals.find(({ address }) => address === current.address)
      : undefined;
  const pageEnvironment = current?.environmentId;
  const pageCore = current?.coreId;
  const pageAddress = current?.address;
  const pageCwd = pageTerminal?.cwd ?? null;
  const role = use(WindowSceneRole);
  useLayoutEffect(() => {
    if (role === "hidden" || !terminalPage || !pageEnvironment || !pageCore || !pageAddress) return;
    publishFocusedTerminal({
      environmentId: pageEnvironment,
      coreId: pageCore,
      address: pageAddress,
      cwd: pageCwd,
    });
    return () =>
      clearFocusedTerminal({
        environmentId: pageEnvironment,
        coreId: pageCore,
        address: pageAddress,
      });
  }, [role, terminalPage, pageEnvironment, pageCore, pageAddress, pageCwd]);
  let errorText = "";
  if (authorize.isError)
    errorText = refusal
      ? REFUSALS[refusal]
      : "Connection failed. Make sure the computer is online and try again.";
  if (logout.isError) errorText = "Could not sign out. Please try again.";

  const workspacePage = result?.kind === "directory" && !terminalPage && !botPage;
  const directory = result?.kind === "directory" ? result.directory : undefined;
  // Remote terminal pages wait for their own first screen off screen (SIGO-344, ADR-0028): the window keeps the previous view and commits the URL on arrival.
  const remotePages = hasSidebar && client.target.via === "relay";
  const pageStaging = useEffectEvent((reference: TerminalReference) => {
    if (!remotePages) return "commit" as const;
    if (!directory) return "pending" as const;
    const live = directory.cores
      .find(({ coreId }) => coreId === reference.coreId)
      ?.terminals.some(
        ({ address, state }) => address === reference.address && state !== "finished",
      );
    // Missing or finished terminals have no first screen to wait for: the page explains their state right away.
    return live ? ("stage" as const) : ("commit" as const);
  });
  useLayoutEffect(
    () => scene.registerPages(environmentId, (reference) => pageStaging(reference)),
    [scene, environmentId],
  );
  useLayoutEffect(() => {
    scene.offerPages(environmentId);
  }, [scene, environmentId, directory, remotePages]);
  const stagedRequest = staged?.request;
  const settleStaged = () => {
    if (stagedRequest) scene.settleStaged(stagedRequest);
  };
  const pageHost = directory && {
    directory,
    recoveries,
    refreshTerminals: environment.refetch,
    onConnectionEnd: environment.probe,
    onViewers: setPageViewers,
  };
  /** Standalone terminal page view: the routed page, or a staged one that reports its first screen. */
  function pageView(reference: TerminalReference, stage: boolean) {
    return (
      pageHost && (
        <TerminalPageHostContext value={pageHost}>
          <TerminalView
            key={pageKey(reference)}
            reference={reference}
            onFirstScreen={stage ? settleStaged : undefined}
          />
        </TerminalPageHostContext>
      )
    );
  }
  const mainChildren = (
    <>
      {environment.isPending && (
        <div role="status" className="flex items-center gap-3">
          <Skeleton className="h-4 w-48" />
          <span className="sr-only">
            {local ? "Looking for local core…" : "Verifying this browser…"}
          </span>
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
                <h1 id="unavailable-heading">Could not reach this computer</h1>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <Alert variant="destructive">
                <AlertDescription>
                  Make sure Companion and core are running on this computer, then try again.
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
          deviceName={(client.connection?.label() ?? browserDeviceLabel()).name}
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
      {pageHost && terminalPage && !current && (
        <TerminalPageHostContext value={pageHost}>
          <Outlet />
        </TerminalPageHostContext>
      )}
      {!hasSidebar && current && pageView(current, false)}
      {!desktop && (result?.kind === "disconnected" || result?.kind === "refused") && (
        <Card asChild>
          <section aria-labelledby="remote-heading">
            <CardHeader>
              <CardTitle>
                <h1 id="remote-heading">
                  {result.kind === "disconnected"
                    ? "Signed out of this computer"
                    : result.reason === "approval_denied"
                      ? "Access denied"
                      : "Could not open this computer"}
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
                Reconnect
              </Button>
              {/* Browser has no sidebar here: offer a link back to My computers. */}
              <Link
                to="/"
                className={cn(buttonVariants({ variant: "secondary" }), "text-fg! no-underline")}
              >
                Back to My computers
              </Link>
            </CardContent>
          </section>
        </Card>
      )}
      {result?.kind === "local_unauthorized" && (
        <Card asChild>
          <section aria-labelledby="local-owner-heading">
            <CardHeader>
              <CardTitle>
                <h1 id="local-owner-heading">Reopen local workbench</h1>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <Alert>
                <AlertDescription>
                  This page&apos;s local credential is no longer valid (Companion restarted, or the
                  one-time token in the URL was already used). Run{" "}
                  {devInstance ? "pnpm dev:open" : "sigo open"} on this computer to open a fresh
                  URL.
                </AlertDescription>
              </Alert>
            </CardContent>
          </section>
        </Card>
      )}
    </>
  );
  const content = <main className={hasSidebar ? "workbench" : undefined}>{mainChildren}</main>;

  const computerDisplayName =
    listedName || (result?.kind === "directory" ? result.directory.name : "") || "This computer";
  // Distinguish banners precisely across scopes: environment transport loss (Companion/Relay) vs local core loss vs remote computer host core loss.
  const banners = (
    <>
      {scopes.transportLost &&
        (scopes.transport === "companion_unavailable" ||
          scopes.transport === "relay_disconnected") &&
        (localCore || result) && (
          <TransportLostBanner
            transport={scopes.transport}
            desktop={desktop}
            computerName={computerDisplayName}
            retries={environment.retryAttempt}
            nextRetryAt={environment.nextRetryAt}
            retrying={environment.isFetching}
            onRetry={() => void environment.refetch()}
          />
        )}
      {coreLost && (
        <DesktopCoreLost
          reconnect={reconnect.snapshot}
          retrying={environment.isFetching}
          hasFrame={Boolean(result)}
          lastFrameAt={lostFrameAt}
          onRetry={reconnect.retryNow}
        />
      )}
      {remoteCoreLost && result && (
        <RemoteCoreLostBanner
          computerName={computerDisplayName}
          coreStatus={activeCoreStatus}
          reconnect={reconnect.snapshot}
          lastFrameAt={lostFrameAt}
          retrying={environment.isFetching}
          onRetry={reconnect.retryNow}
        />
      )}
    </>
  );
  const footer = coreLost && <DesktopCoreLostFooter />;
  const notices = (
    <>
      {banners}
      {content}
      {footer}
    </>
  );
  // Terminal pages kept in their own keyed layers: the routed page, plus a page staged off screen for the current open intent.
  // A staged page turns into the routed one in place (same key and tree position), so its drawn first screen survives the URL commit.
  const pages = [current, staged?.reference].filter(
    (reference, index, all): reference is TerminalReference =>
      !!reference &&
      all.findIndex((other) => !!other && pageKey(other) === pageKey(reference)) === index,
  );
  // Three DeskShell regions: Sidebar | Tab bar / Pane stage (decision 0063: no bottom status bar).
  // Directory pages get tab bar and pane stage from Workspace (active tab and focused pane live there); terminal pages show a single terminal.
  if (!hasSidebar) return content;
  return (
    <CoreLinkContext
      value={{
        lost: scopes.pausesPanes,
        recoveries,
        reportFrame,
        probeEnvironment: environment.probe,
        computer:
          computer.lost && result?.kind === "directory"
            ? {
                name: computerDisplayName,
                since: computer.since,
                retrying: environment.isFetching,
                retry: () => void environment.refetch(),
                scope: remoteCoreLost ? "local_core" : "client_transport",
                state: remoteCoreLost
                  ? (activeCoreStatus?.state ?? "unreachable")
                  : scopes.transport,
                ...(remoteCoreLost && {
                  message: `${computerDisplayName} core unreachable · showing last view before disconnect`,
                }),
              }
            : undefined,
      }}
    >
      {/* Keep Workspace mounted underneath the standalone terminal page (ADR-0028: terminals stay mounted) so clicking back to a Space or Tab presents in place. */}
      {result?.kind === "directory" && (
        <WorkbenchLayer hidden={!workspacePage}>
          <WindowSceneRole value={workspacePage ? role : "hidden"}>
            <Workspace
              directory={result.directory}
              selectedSpace={selectedSpace}
              sidebarCollapsed={sidebarCollapsed}
              refreshTerminals={environment.refetch}
              leading={workspacePage ? leading : null}
              notices={workspacePage ? notices : null}
            />
          </WindowSceneRole>
        </WorkbenchLayer>
      )}
      {directory &&
        pages.map((reference) => {
          const shown = !!current && pageKey(current) === pageKey(reference);
          const stage = !!staged && pageKey(staged.reference) === pageKey(reference);
          return (
            <WorkbenchLayer key={pageKey(reference)} hidden={!shown}>
              <section className="workbench-tabs" aria-label="Tab bar">
                {shown && leading}
                <div className="workbench-tabs-fill" />
                <WorkbenchTabStatus
                  directory={directory}
                  viewers={
                    shown ? viewerNames([pageViewers], localEnvironmentId !== undefined) : []
                  }
                />
              </section>
              <div className="workbench-panes">
                {shown && banners}
                <main className="workbench">
                  {shown && mainChildren}
                  {pageView(reference, stage)}
                </main>
                {shown && footer}
              </div>
              {/* Standalone terminal pages have no pane stage: Cmd+T ("New tab") and "New terminal" are handled here. */}
              {shown && (
                <StandaloneNewTerminal
                  directory={directory}
                  reference={reference}
                  refreshTerminals={environment.refetch}
                />
              )}
            </WorkbenchLayer>
          );
        })}
      {botPage && bot.botId && (
        <WorkbenchLayer hidden={false}>
          <BotChatView environmentId={environmentId} botId={bot.botId} leading={leading} />
        </WorkbenchLayer>
      )}
      {!workspacePage && !(directory && current) && !botPage && (
        <>
          <section className="workbench-tabs" aria-label="Tab bar">
            {leading}
            <div className="workbench-tabs-fill" />
            <WorkbenchTabStatus
              directory={result?.kind === "directory" ? result.directory : undefined}
              viewers={current ? viewerNames([pageViewers], localEnvironmentId !== undefined) : []}
            />
          </section>
          <div className="workbench-panes">{notices}</div>
        </>
      )}
    </CoreLinkContext>
  );
}

/**
 * Local entry (desktop and local browser): run first-launch onboarding (DeskCoreMissing) before entering the workbench.
 * The completion flag lives in the local environment and is shared by both; do not block if onboarding state cannot be read.
 */
function LocalEntry(props: WorkbenchPageProps) {
  const onboarding = useOnboarding();
  if (onboarding.isPending) return <div role="status">Opening…</div>;
  if (onboarding.data?.pending) return <DesktopWelcome />;
  return <WorkbenchFrame {...props} />;
}

/**
 * Page for `/computers/$environmentId`: either the local workbench (desktop or local browser, after onboarding) or a computer opened via Relay.
 * Workbench identity comes from the outer WorkbenchContext; Settings is a modal overlaid on the workbench (`settings` in URL search).
 */
export function WorkbenchPage(props: WorkbenchPageProps) {
  const { localEnvironmentId } = useWorkbench();
  if (localEnvironmentId !== undefined) return <LocalEntry {...props} />;
  return <WorkbenchFrame {...props} />;
}
