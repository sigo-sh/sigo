import { randomUUID } from "node:crypto";
import { homedir, hostname } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { readLocalCredential } from "@sigo/access/server";
import {
  DESKTOP_PROTOCOL,
  DESKTOP_WORKBENCH_HOST,
  DESKTOP_WORKBENCH_SCHEME,
} from "@sigo/accounts/contract";
import { CORE_POWER_PATH, type CorePowerEventKind } from "@sigo/environment/contract";
import { readRelayOrigin } from "@sigo/relay/contract";
import type { HandoffPresence } from "@sigo/terminals/contract";
import {
  app,
  BrowserWindow,
  clipboard,
  ipcMain,
  protocol,
  session,
  shell,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
} from "electron";
import { z } from "zod";

import { DesktopAccount } from "./account.ts";
import { readTerminalClipboard } from "./clipboard-image.ts";
import { CompanionClient, findServingCompanion, type OwnerSession } from "./companion-client.ts";
import { CompanionEnvironment } from "./companion-environment.ts";
import { CompanionHost } from "./companion-host.ts";
import { watchPresence } from "./desktop-presence.ts";
import { readDevWorkbench, serveDevPage } from "./dev-workbench.ts";
import { externalLinkTarget } from "./external-links.ts";
import { launchedAtLogin, LoginItem } from "./login-item.ts";
import { DesktopProcessLog } from "./process-log.ts";
import { QuitGuard } from "./quit-guard.ts";
import { forgetLegacyDeviceKeys, issueRelayGrant, readRelayCredential } from "./relay-account.ts";
import { createDesktopShortcutMenu, shortcutChannels } from "./shortcuts.ts";
import { TerminalRecords, terminalRecordsChannels } from "./terminal-records.ts";
import { SigoTray, trayStatus } from "./tray.ts";
import { WorkbenchAssets } from "./workbench-assets.ts";
import { isApiPath } from "./workbench-paths.ts";
import { grantsWorkbenchPermission } from "./workbench-permissions.ts";
import { refuse, serveWorkbenchApi } from "./workbench-protocol.ts";

const scheme = DESKTOP_WORKBENCH_SCHEME;
const host = DESKTOP_WORKBENCH_HOST;
const workbenchUrl = `${scheme}://${host}/`;
const accountChannels = {
  state: "account-state",
  signIn: "account-sign-in",
  cancel: "account-cancel-sign-in",
  signOut: "account-sign-out",
  environments: "account-environments",
  issueAddDeviceLogin: "account-issue-add-device-login",
  cancelAddDeviceLogin: "account-cancel-add-device-login",
  changed: "account-changed",
} as const;
/** Companion lifecycle event (Host capability): pushed to the window when serving state changes so it reconnects terminal streams and re-reports focus. */
const companionChangedChannel = "companion-changed";
const loginItemChannels = {
  state: "login-item-state",
  set: "login-item-set",
  changed: "login-item-changed",
} as const;
const relayChannels = {
  credential: "relay-credential",
  grant: "relay-grant",
  cloudRequest: "cloud-request",
} as const;

/** Name Desktop reports when enrolling as a device on other Environments: this computer's hostname (same source as in "My computers"). */
function deviceName() {
  return hostname().slice(0, 64) || "Sigo";
}

function isWorkbench(url: string) {
  const parsed = URL.parse(url);
  return (
    parsed?.protocol === scheme + ":" &&
    parsed.host === host &&
    !parsed.username &&
    !parsed.password
  );
}

protocol.registerSchemesAsPrivileged([
  {
    scheme,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      codeCache: true,
    },
  },
]);

app.setName("Sigo");

// `pnpm dev:desktop` (SIGO-168): pages come from Vite and userData lives in the dev instance directory so single-instance lock does not collide with daily Sigo.
const dev = readDevWorkbench(process.env, app.isPackaged);
if (dev) {
  app.setPath("userData", dev.userData);
  // Electron only closes windows on SIGTERM and tray apps stay resident after closing windows; force quit when the dev runner stops Desktop.
  process.once("SIGTERM", () => app.quit());
}

// Deep links (sign-in callbacks) and second launches are handed to the running instance; macOS open-url may arrive before ready, so queue them.
const deepLinks: string[] = [];
let deliverDeepLink: ((url: string) => void) | undefined;
function receiveDeepLink(url: string) {
  if (deliverDeepLink) deliverDeepLink(url);
  else deepLinks.push(url);
}
function findDeepLink(argv: readonly string[]) {
  return argv.find((arg) => arg.startsWith(DESKTOP_PROTOCOL + ":"));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("open-url", (event, url) => {
    event.preventDefault();
    receiveDeepLink(url);
  });
  const initial = findDeepLink(process.argv);
  if (initial) deepLinks.push(initial);
  void app
    .whenReady()
    .then(start)
    .catch((error: unknown) => {
      console.error(error);
      app.exit(1);
    });
}

function testRestartDelay(envName: string): number | undefined {
  if (app.isPackaged) return undefined;
  const raw = process.env[envName];
  if (!raw) return undefined;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 && parsed <= 30_000 ? parsed : undefined;
}

async function start() {
  const stateDirectory = process.env.SIGO_STATE_DIR || join(homedir(), ".sigo");
  const companionRestartDelayMs = testRestartDelay("SIGO_TEST_COMPANION_RESTART_MS");

  // Current workbench window; declared early because host state callbacks may fire synchronously before a window opens.
  let window:
    | { view: BrowserWindow; lifetime: AbortController; companion: OwnerSession }
    | undefined;
  // Tray is created once Account is ready; earlier state changes are picked up by its initial refresh.
  let tray: SigoTray | undefined;
  let trayRevision = 0;
  // Tray status depends on both CompanionHost state and Account state; Account state is async, so apply only the latest refresh.
  async function refreshTray() {
    if (!tray) return;
    const revision = ++trayRevision;
    try {
      const status = trayStatus(companion.state, await account.state());
      if (revision === trayRevision) tray.show(status);
    } catch (error: unknown) {
      console.error(error);
    }
  }
  // Structured diagnostic log for the desktop main process: records Companion exits and restart recoveries, merged with Companion logs via IPC.
  const processLog = new DesktopProcessLog();

  // Companion stays resident in a utility process: remains online after closing the window, and is gracefully stopped when quitting the app.
  const companion = new CompanionHost(
    fileURLToPath(new URL("./companion-process.js", import.meta.url)),
    {
      onStateChange: () => {
        window?.view.webContents.send(companionChangedChannel, companion.serving);
        void refreshTray();
        // After Companion restarts or changes host, it forgets Desktop's away state: re-report the latest one (the window re-reports focus itself).
        if (companion.serving && presence) reportPresence(presence);
      },
      onDiagnostic: (event) => processLog.recordCompanion(event),
      // CLI Companion already running: verify via local credentials in the state directory and connect directly without spawning a competing child process.
      probe: (signal) => findServingCompanion(stateDirectory, signal),
      ...(companionRestartDelayMs !== undefined && { restartDelayMs: companionRestartDelayMs }),
    },
  );
  // One Environment service per computer (ADR-0014): the workbench window and main process are both Local owner clients of Companion, and the main process holds no Environment state.
  // When a CLI Companion is already serving the same state directory, Desktop still connects to it via local credentials (external).
  const companionClient = new CompanionClient({
    stateDirectory,
    // In dev mode, `pnpm dev` runs Companion on this state directory: connect directly without waiting for host state.
    whenServing: (signal) => (dev ? Promise.resolve() : companion.whenServing(signal)),
  });
  /** Session for the main process's own requests (computer away state, clearing focus on window close, Environment id, Account linking). */
  const hostSession = companionClient.session();
  // Query Companion for Environment id and Account linking: the main process never reads or writes the Environment state directory directly (ADR-0014).
  const environment = new CompanionEnvironment(hostSession);
  async function hostRequest(path: string, json: unknown) {
    const response = await hostSession.fetch({
      method: "POST",
      path,
      contentType: "application/json",
      body: new TextEncoder().encode(JSON.stringify(json)),
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Companion ${path} ${response.status}`);
    }
    const body: unknown = await response.json();
    return body;
  }
  /** Latest computer away state (from powerMonitor); re-reported after Companion restarts. */
  let presence: HandoffPresence | undefined;
  function reportPresence(report: HandoffPresence) {
    presence = report;
    hostRequest("/api/handoff/presence", report).catch((error: unknown) => console.error(error));
  }
  /** Notify Companion of system suspend/resume so it pauses heartbeats and re-verifies the local core session immediately on wake (SIGO-257). */
  function reportCorePower(event: CorePowerEventKind, at: number) {
    hostRequest(CORE_POWER_PATH, { event, at }).catch((error: unknown) => console.error(error));
  }
  // Do not host a second Companion in dev mode: it would race for the state directory with the dev runner's Companion (e.g. during dev Companion restarts).
  if (!dev) void companion.launch();
  // Unified quit paths (tray, app menu, Dock, Cmd+Q): confirm while online, then stop Companion before allowing exit.
  const quitGuard = new QuitGuard({
    needsConfirmation: () => tray?.status.kind === "online",
    beforeExit: () => companion.stop(),
  });

  // Launch-at-login toggle: follows Account state unless overridden by the user (on at sign-in, off at sign-out).
  const loginItem = new LoginItem({
    onChange: () => window?.view.webContents.send(loginItemChannels.changed),
  });
  const account = new DesktopAccount({
    service: readRelayOrigin(process.env.SIGO_SERVICE_ORIGIN),
    environment: {
      id: async () => (await environment.local()).id,
      linkStatus: (signal) => environment.linkStatus(signal),
      link: (service, bearer) => environment.link(service, bearer),
    },
    onChange: () => {
      loginItem.followAccount(account.signedIn);
      window?.view.webContents.send(accountChannels.changed);
      void refreshTray();
    },
  });
  // Other Environments under the Account are opened by the renderer via Web's Relay client (SIGO-167): the main process holds no device keys, so delete any pre-upgrade file.
  forgetLegacyDeviceKeys(app.getPath("userData"));
  loginItem.followAccount(account.signedIn);
  deliverDeepLink = (url) => void account.handleDeepLink(url);
  for (const url of deepLinks.splice(0)) deliverDeepLink(url);
  // Static assets are served directly from the web build output directory by the protocol handler (ADR-0011).
  // The SPA shell includes the local environment marker (same format as Companion's hosted local page): the local Environment id is provided via the page, not a Host API.
  // The id is fetched from Companion when first serving a page (waiting until Companion is serving), then remains constant.
  let assets: Promise<WorkbenchAssets> | undefined;
  function workbenchAssets() {
    assets ??= environment.local().then(
      ({ id }) =>
        new WorkbenchAssets(dirname(fileURLToPath(import.meta.resolve("@sigo/web/assets"))), {
          ...(account.service && { service: account.service }),
          environmentId: id,
        }),
      (error: unknown) => {
        assets = undefined;
        throw error;
      },
    );
    return assets;
  }

  const desktopSession = session.fromPartition("persist:sigo-workbench");
  // Only allow local font reads for the terminal renderer (SIGO-187); deny all other permissions.
  desktopSession.setPermissionRequestHandler((_contents, permission, callback, details) =>
    callback(grantsWorkbenchPermission(permission, details.requestingUrl, isWorkbench)),
  );
  desktopSession.setPermissionCheckHandler((_contents, permission, origin) =>
    grantsWorkbenchPermission(permission, origin, isWorkbench),
  );
  // Terminal data channel (ADR-0028, SIGO-289): directly to Companion via MessagePort when managed, or directly from the worker over loopback WebSocket when unmanaged;
  // the main process only hands off the port or injects the handshake cookie and never touches terminal bytes.
  const records = new TerminalRecords({
    openHosted: (port, cookie) => companion.openRecords(port, cookie),
    window: () =>
      window && {
        contents: window.view.webContents,
        owner: window.companion,
        lifetime: window.lifetime.signal,
      },
  });
  records.install(desktopSession);
  desktopSession.protocol.handle(scheme, async (request) => {
    const current = window;
    const url = new URL(request.url);
    // Window identity: this protocol only serves the currently open workbench window (sole user of this session partition); reject once closed.
    if (!current || current.lifetime.signal.aborted || !isWorkbench(request.url))
      return refuse(403);
    // `/api/` is the sole non-page prefix in this protocol: all other GETs are pages or static files, falling back to the SPA shell when missing.
    if (!isApiPath(url.pathname)) {
      if (request.method !== "GET") return refuse(405);
      // Dev mode: forward pages and static files to Vite (HMR); packaged builds never enter here.
      if (dev) return serveDevPage(request, dev.webOrigin, account.service);
      try {
        return await (await workbenchAssets()).serve(url.pathname);
      } catch (error: unknown) {
        // Companion stayed unavailable: local Environment cannot be identified, so let the page reload and retry later.
        console.error(error);
        return refuse(503);
      }
    }
    // Local APIs are forwarded to Companion (ADR-0011, ADR-0014); other Environments are opened by the renderer via Relay.
    return serveWorkbenchApi(request, current);
  });

  function assertWorkbench(event: IpcMainEvent | IpcMainInvokeEvent) {
    if (
      !window ||
      event.sender !== window.view.webContents ||
      event.senderFrame !== event.sender.mainFrame ||
      !event.senderFrame ||
      !isWorkbench(event.senderFrame.url)
    )
      throw new Error("Invalid local workbench sender.");
  }
  ipcMain.handle("workbench-clipboard-read", (event) => {
    assertWorkbench(event);
    if (!window?.view.isFocused()) throw new Error("Workbench window is not focused.");
    return readTerminalClipboard();
  });
  ipcMain.handle("workbench-clipboard-read-text", (event) => {
    assertWorkbench(event);
    if (!window?.view.isFocused()) throw new Error("Workbench window is not focused.");
    return clipboard.readText();
  });
  ipcMain.handle("workbench-clipboard-write-text", (event, value: unknown) => {
    assertWorkbench(event);
    if (!window?.view.isFocused()) throw new Error("Workbench window is not focused.");
    return clipboard.writeText(z.string().parse(value));
  });
  ipcMain.on(terminalRecordsChannels.connect, (event) => {
    try {
      assertWorkbench(event);
    } catch (error: unknown) {
      console.error(error);
      return;
    }
    if (!window) return;
    void records.connect({
      contents: window.view.webContents,
      owner: window.companion,
      lifetime: window.lifetime.signal,
    });
  });
  ipcMain.handle(accountChannels.state, (event) => {
    assertWorkbench(event);
    return account.state();
  });
  ipcMain.handle(accountChannels.signIn, (event, provider: unknown) => {
    assertWorkbench(event);
    return account.signIn(provider);
  });
  ipcMain.handle(accountChannels.cancel, (event) => {
    assertWorkbench(event);
    account.cancelSignIn();
  });
  ipcMain.handle(accountChannels.signOut, (event) => {
    assertWorkbench(event);
    return account.signOut();
  });
  ipcMain.handle(accountChannels.environments, (event) => {
    assertWorkbench(event);
    return account.environments();
  });
  // Account material needed by the renderer to open other Environments under the Account via Relay (SIGO-167):
  // Bearer never leaves the main process; only issue a short-lived JWT for Relay admission and a one-time grant signed for the renderer's device public key.
  ipcMain.handle(relayChannels.credential, (event) => {
    assertWorkbench(event);
    return readRelayCredential(account);
  });
  ipcMain.handle(relayChannels.grant, (event, environmentId: unknown, key: unknown) => {
    assertWorkbench(event);
    return issueRelayGrant(account, environmentId, key);
  });
  const cloudRequestSchema = z.object({
    method: z.enum(["GET", "POST", "PUT", "DELETE"]),
    path: z.string().min(1),
    body: z.string().optional(),
  });
  ipcMain.handle(relayChannels.cloudRequest, (event, raw: unknown) => {
    assertWorkbench(event);
    const parsed = cloudRequestSchema.safeParse(raw);
    if (!parsed.success) return undefined;
    return account.cloudRequest(parsed.data);
  });
  // One-time login handoff credential for "Add phone": the Account session stays in the main process (Host capability), while tickets are requested from Companion via API by the window.
  // Returns undefined when signed out or when this Environment is not linked to an Account.
  ipcMain.handle(accountChannels.issueAddDeviceLogin, async (event) => {
    assertWorkbench(event);
    const owner = await account.addDeviceAccount();
    const login = owner && (await account.issueAddDeviceLogin());
    if (!owner || !login) return undefined;
    return {
      service: owner.service.origin,
      account: owner.name,
      ...(owner.provider && { provider: owner.provider }),
      ...login,
    };
  });
  ipcMain.handle(accountChannels.cancelAddDeviceLogin, (event, token: unknown) => {
    assertWorkbench(event);
    if (typeof token !== "string") throw new Error("Invalid add-device login.");
    return account.cancelAddDeviceLogin(token);
  });

  // Handoff: the window reports the last focused Terminal via API; computer away state comes from powerMonitor and is reported by the main process via API.
  // watchPresence reports once at startup using the actual idle/locked state, then only on transitions. Companion uses this to distinguish "Desktop present" from
  // "CLI host / unattended" and decide whether to push Done notifications (only notify when away from computer).
  const stopPresence = watchPresence(reportPresence, reportCorePower);

  const livePreviewRequestSchema = z.object({
    title: z.string().trim().min(1).max(200),
    grantToken: z.string().min(16).max(512),
    redeemUrl: z.string().url().max(2048).optional(),
  });
  ipcMain.handle("desktop-open-live-preview", (event, raw: unknown) => {
    assertWorkbench(event);
    const parsed = livePreviewRequestSchema.parse(raw);
    let redeemUrl: string;
    let allowedOrigin: string;
    let allowedPrefix: string;
    if (parsed.redeemUrl) {
      const target = new URL(parsed.redeemUrl);
      const isLoopback =
        target.protocol === "http:" &&
        (target.hostname === "127.0.0.1" || target.hostname === "localhost") &&
        target.pathname === "/preview/redeem";
      const isRelayPreview =
        (target.protocol === "https:" || target.protocol === "http:") &&
        /^\/v1\/environments\/[^/]+\/preview\/redeem$/.test(target.pathname);
      if (!isLoopback && !isRelayPreview) {
        throw new Error("Invalid Live Preview redeem URL.");
      }
      redeemUrl = target.href;
      allowedOrigin = target.origin;
      allowedPrefix = isLoopback ? "/preview/" : target.pathname.replace(/\/redeem$/, "/");
    } else {
      const credential = readLocalCredential(stateDirectory);
      if (!credential) throw new Error("Companion unavailable for Live Preview.");
      allowedOrigin = credential.origin.origin;
      allowedPrefix = "/preview/";
      redeemUrl = `${allowedOrigin}/preview/redeem?grant=${encodeURIComponent(parsed.grantToken)}`;
    }
    const previewSession = session.fromPartition(`live-preview-${randomUUID()}`, { cache: false });
    const previewWindow = new BrowserWindow({
      title: parsed.title,
      width: 1120,
      height: 760,
      webPreferences: {
        session: previewSession,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
      },
    });
    previewWindow.webContents.setWindowOpenHandler(({ url }) => {
      const target = externalLinkTarget(url);
      if (target) void shell.openExternal(target).catch(() => undefined);
      return { action: "deny" };
    });
    previewWindow.webContents.on("will-navigate", (navEvent, url) => {
      const parsedNav = URL.parse(url);
      if (!parsedNav) {
        navEvent.preventDefault();
        return;
      }
      const matchesAllowed =
        parsedNav.origin === allowedOrigin && parsedNav.pathname.startsWith(allowedPrefix);
      // Companion's main loopback origin redirects `/preview/redeem` to its dedicated isolated loopback preview origin.
      const matchesIsolatedLoopback =
        allowedPrefix === "/preview/" &&
        parsedNav.protocol === "http:" &&
        parsedNav.hostname === "127.0.0.1" &&
        parsedNav.pathname.startsWith("/preview/");
      if (!matchesAllowed && !matchesIsolatedLoopback) {
        navEvent.preventDefault();
      }
    });
    void previewWindow.loadURL(redeemUrl).catch((error: unknown) => {
      console.error(error);
    });
  });

  ipcMain.handle("desktop-process-log", (event) => {
    assertWorkbench(event);
    return processLog.entries();
  });
  ipcMain.handle(loginItemChannels.state, (event) => {
    assertWorkbench(event);
    return loginItem.state();
  });
  ipcMain.handle(loginItemChannels.set, (event, openAtLogin: unknown) => {
    assertWorkbench(event);
    return loginItem.set(openAtLogin);
  });

  const shortcutMenu = createDesktopShortcutMenu();
  ipcMain.handle(shortcutChannels.snapshot, (event, raw: unknown) => {
    assertWorkbench(event);
    shortcutMenu.sync(raw);
  });
  ipcMain.handle(shortcutChannels.result, (event, raw: unknown) => {
    assertWorkbench(event);
    shortcutMenu.result(raw);
  });
  ipcMain.handle(shortcutChannels.zoom, (event, raw: unknown) => {
    assertWorkbench(event);
    shortcutMenu.zoom(raw);
  });

  function openWindow() {
    const view = new BrowserWindow({
      title: "Sigo",
      width: 1280,
      height: 900,
      // MainCards board: no system title bar; traffic lights sit vertically centered in the 44px top sidebar row.
      ...(process.platform === "darwin" && {
        titleBarStyle: "hiddenInset" as const,
        trafficLightPosition: { x: 18, y: 20 },
      }),
      webPreferences: {
        session: desktopSession,
        preload: fileURLToPath(new URL("./preload.cjs", import.meta.url)),
        // Account service and local device name (Host Account session): renderer connects to this service when opening other Environments via Relay and reports this computer's name when redeeming grants (SIGO-167).
        additionalArguments: [
          ...(account.service ? [`--sigo-service=${account.service.origin}`] : []),
          `--sigo-device-name=${deviceName()}`,
        ],
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
      },
    });
    quitGuard.watch(view);
    const lifetime = new AbortController();
    // One Local owner session per window: independent takeover scope; its observation streams close with `lifetime` on window close.
    window = { view, lifetime, companion: companionClient.session() };
    // Never open new windows; web and mailto links clicked in a Terminal are handed to the system browser.
    view.webContents.setWindowOpenHandler(({ url }) => {
      const target = externalLinkTarget(url);
      if (target) void shell.openExternal(target).catch(() => undefined);
      return { action: "deny" };
    });
    shortcutMenu.attach(view);
    view.webContents.on("will-navigate", (event, url) => {
      if (!isWorkbench(url)) event.preventDefault();
    });
    view.once("closed", () => {
      lifetime.abort();
      window = undefined;
      // No focused Terminal once the window is closed.
      hostRequest("/api/handoff/focus", { terminal: null, since: Date.now() }).catch(
        (error: unknown) => console.error(error),
      );
    });
    void view.loadURL(workbenchUrl).catch((error: unknown) => {
      if (!lifetime.signal.aborted) console.error(error);
    });
  }

  function showWindow() {
    if (!window) {
      openWindow();
      return;
    }
    if (window.view.isMinimized()) window.view.restore();
    window.view.focus();
  }
  app.on("activate", showWindow);
  app.on("second-instance", (_event, argv) => {
    showWindow();
    const link = findDeepLink(argv);
    if (link) receiveDeepLink(link);
  });
  // Closing all windows does not quit: Companion stays online. Users on all platforms can reopen the window or quit from the tray (macOS menu bar), and macOS users can also reopen from the Dock.
  app.on("window-all-closed", () => undefined);
  // Account state may take a moment from the Account service; initialize the tray as restarting, then refresh immediately with the actual status.
  tray = new SigoTray(
    { kind: "restarting" },
    {
      open: showWindow,
      quit: () => app.quit(),
    },
  );
  void refreshTray();
  app.once("will-quit", stopPresence);
  // Do not open a window on login launch: only Companion runs in the background; open the workbench later from the Dock or tray.
  if (!launchedAtLogin(process.argv)) openWindow();
}
