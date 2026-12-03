import { homedir, hostname } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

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
import { TerminalHostProcess, terminalHostChannels } from "./terminal-host.ts";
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
/** Companion 生命周期事件（Host 能力）：在服务与否变化时推给窗口，窗口据此重连终端流、补报焦点。 */
const companionChangedChannel = "companion-changed";
const loginItemChannels = {
  state: "login-item-state",
  set: "login-item-set",
  changed: "login-item-changed",
} as const;
const relayChannels = {
  credential: "relay-credential",
  grant: "relay-grant",
} as const;

/** 桌面作为设备接入别的电脑时自报的名字：这台电脑的主机名（与「我的电脑」里的名字同一来源）。 */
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

// `pnpm dev:desktop`（SIGO-168）：页面取自 Vite，userData 放在开发实例目录，与日常 Sigo 互不占单实例锁。
const dev = readDevWorkbench(process.env, app.isPackaged);
if (dev) {
  app.setPath("userData", dev.userData);
  // Electron 收到 SIGTERM 只关窗口，托盘 App 关窗后照样常驻；开发入口结束桌面窗口时要它真正退出。
  process.once("SIGTERM", () => app.quit());
}

// 深链（登录回调）和再次启动都交给已运行的实例；macOS 的 open-url 可能早于 ready 到达，先排队。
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
  const terminalHostRestartDelayMs = testRestartDelay("SIGO_TEST_TERMINAL_HOST_RESTART_MS");

  // 当前工作台窗口；托管状态等回调可能在窗口打开前同步触发，先声明。
  let window:
    | { view: BrowserWindow; lifetime: AbortController; companion: OwnerSession }
    | undefined;
  // 托盘在账号就绪后创建；在那之前的状态变化由创建时的首次刷新补上。
  let tray: SigoTray | undefined;
  let trayRevision = 0;
  // 托盘状态同时取决于托管状态和账号状态；账号状态要异步读，只采用最后一次刷新的结果。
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
  // 桌面主进程结构化诊断日志：记录 Companion 退出与 TerminalHost 断流/重启，经 IPC 与 Companion 日志合并展示。
  const processLog = new DesktopProcessLog();

  // Companion 在 utility process 里常驻：关窗后仍在线，退出 App 时先让它优雅停止。
  const companion = new CompanionHost(
    fileURLToPath(new URL("./companion-process.js", import.meta.url)),
    {
      onStateChange: () => {
        window?.view.webContents.send(companionChangedChannel, companion.serving);
        void refreshTray();
        // Companion 重启或换了宿主后不记得桌面的离开状态：按最近一次重新报告（窗口自己补报焦点）。
        if (companion.serving && presence) reportPresence(presence);
      },
      onDiagnostic: (event) => processLog.recordCompanion(event),
      // 命令行的 Companion 先在运行：经状态目录里的本机凭据确认，直接连它，不起子进程抢锁。
      probe: (signal) => findServingCompanion(stateDirectory, signal),
      ...(companionRestartDelayMs !== undefined && { restartDelayMs: companionRestartDelayMs }),
    },
  );
  // 一台电脑一个环境服务（ADR-0014）：工作台窗口与主进程都是 Companion 的本机主人客户端，主进程不持有环境状态。
  // 命令行的 Companion 先在运行时，同一个状态目录上它在服务，桌面照样经本机凭据连它（external）。
  const companionClient = new CompanionClient({
    stateDirectory,
    // 开发模式由 `pnpm dev` 起好的 Companion 服务这个状态目录：直接连，不等托管状态。
    whenServing: (signal) => (dev ? Promise.resolve() : companion.whenServing(signal)),
  });
  /** 主进程自己的请求（电脑离开状态、关窗清焦点、环境 id、挂账号）用的会话。 */
  const hostSession = companionClient.session();
  // 环境 id 与挂账号都问 Companion：主进程不读写环境状态目录（ADR-0014）。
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
  /** 最近一次电脑离开状态（powerMonitor）；Companion 重启就绪后补报。 */
  let presence: HandoffPresence | undefined;
  function reportPresence(report: HandoffPresence) {
    presence = report;
    hostRequest("/api/handoff/presence", report).catch((error: unknown) => console.error(error));
  }
  /** 通知 Companion 系统睡眠/唤醒，暂停心跳并在唤醒后立即复核本机 core 会话（SIGO-257）。 */
  function reportCorePower(event: CorePowerEventKind, at: number) {
    hostRequest(CORE_POWER_PATH, { event, at }).catch((error: unknown) => console.error(error));
  }
  // 开发模式不托管第二个 Companion：它会和开发入口的 Companion 抢状态目录（开发 Companion 重启的间隙）。
  if (!dev) void companion.launch();
  // 终端 Host（ADR-0017）：独立的 utility process，开发模式也启动；主进程只在开窗时交接端口。
  const terminalHost = new TerminalHostProcess(
    fileURLToPath(new URL("./terminal-host-process.js", import.meta.url)),
    (target) =>
      window?.view.webContents === target ? window.companion.newHostAttachmentScope() : undefined,
    {
      ...(terminalHostRestartDelayMs !== undefined && { baseDelayMs: terminalHostRestartDelayMs }),
      onDiagnostic: (event) => processLog.recordTerminalHost(event),
    },
  );
  // 所有退出路径（托盘、应用菜单、Dock、Cmd+Q）：在线时先确认，再停掉 Companion 放行。
  const quitGuard = new QuitGuard({
    needsConfirmation: () => tray?.status.kind === "online",
    beforeExit: () => companion.stop(),
  });
  app.once("will-quit", () => terminalHost.stop());

  // 开机启动开关：用户没改过时随账号走，登录开、退出关。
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
  // 账号下其他电脑由渲染进程经 Web 的中继客户端打开（SIGO-167）：主进程不持设备钥，升级前存的那份删掉。
  forgetLegacyDeviceKeys(app.getPath("userData"));
  loginItem.followAccount(account.signedIn);
  deliverDeepLink = (url) => void account.handleDeepLink(url);
  for (const url of deepLinks.splice(0)) deliverDeepLink(url);
  // 静态资源由协议 handler 直接从 web 产物目录返回（ADR-0011）。
  // SPA 壳带本机环境标记（与 Companion 托管的本机页面同一种）：本机环境 id 经页面给出，不经 Host 接口。
  // id 向 Companion 要，第一次托管页面时等它在服务；拿到后不再变。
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
  // 只放行终端渲染器读本机字体（SIGO-187），其余权限一律拒绝。
  desktopSession.setPermissionRequestHandler((_contents, permission, callback, details) =>
    callback(grantsWorkbenchPermission(permission, details.requestingUrl, isWorkbench)),
  );
  desktopSession.setPermissionCheckHandler((_contents, permission, origin) =>
    grantsWorkbenchPermission(permission, origin, isWorkbench),
  );
  desktopSession.protocol.handle(scheme, async (request) => {
    const current = window;
    const url = new URL(request.url);
    // 窗口身份：协议只服务当前打开着的工作台窗口（session 分区只有它在用），窗口关闭后一律拒绝。
    if (!current || current.lifetime.signal.aborted || !isWorkbench(request.url))
      return refuse(403);
    // `/api/` 是协议里唯一的非页面前缀：其余 GET 都是页面或静态文件，找不到文件时回退 SPA 壳。
    if (!isApiPath(url.pathname)) {
      if (request.method !== "GET") return refuse(405);
      // 开发模式：页面与静态文件转给 Vite（热更新）；打包产物不会进这里。
      if (dev) return serveDevPage(request, dev.webOrigin, account.service);
      try {
        return await (await workbenchAssets()).serve(url.pathname);
      } catch (error: unknown) {
        // Companion 一直不在服务：认不出本机环境，页面稍后重新载入再试。
        console.error(error);
        return refuse(503);
      }
    }
    // 本机接口转给 Companion（ADR-0011、ADR-0014）；另一台电脑由渲染进程经中继自己打开。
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
    if (!window?.view.isFocused()) throw new Error("工作台未获得焦点。");
    return readTerminalClipboard();
  });
  ipcMain.handle("workbench-clipboard-read-text", (event) => {
    assertWorkbench(event);
    if (!window?.view.isFocused()) throw new Error("工作台未获得焦点。");
    return clipboard.readText();
  });
  ipcMain.handle("workbench-clipboard-write-text", (event, value: unknown) => {
    assertWorkbench(event);
    if (!window?.view.isFocused()) throw new Error("工作台未获得焦点。");
    return clipboard.writeText(z.string().parse(value));
  });
  // 页面加载或重载时要一条终端 Host 端口：新建一对，一头给 Host，一头经 preload 交给页面，主进程之后不经手数据。
  ipcMain.on(terminalHostChannels.connect, (event) => {
    try {
      assertWorkbench(event);
    } catch (error: unknown) {
      console.error(error);
      return;
    }
    terminalHost.connect(event.sender);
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
  // 渲染进程经中继打开账号下其他电脑要的账号材料（SIGO-167）：Bearer 不出主进程，只给中继放行用的短期 JWT
  // 和为渲染进程设备公钥代签的一次性 grant。
  ipcMain.handle(relayChannels.credential, (event) => {
    assertWorkbench(event);
    return readRelayCredential(account);
  });
  ipcMain.handle(relayChannels.grant, (event, environmentId: unknown, key: unknown) => {
    assertWorkbench(event);
    return issueRelayGrant(account, environmentId, key);
  });
  // 「添加手机」的一次性登录交接凭据：账号会话在主进程（Host 能力），ticket 由窗口经 API 向 Companion 要。
  // 未登录或这台电脑没挂到账号时不签（返回 undefined）。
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

  // 接力：窗口自己经 API 报告最后聚焦的终端；电脑离开状态来自 powerMonitor，由主进程经 API 报告。
  // watchPresence 起步时按实际空闲 / 锁屏状态报一次，之后只报翻转。Companion 据此区分「有桌面且在场」与
  // 「命令行宿主、没人看」，决定已完成要不要推（只在离开电脑时提醒）。
  const stopPresence = watchPresence(reportPresence, reportCorePower);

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
      // MainCards 画板：没有系统标题栏，红绿灯落在侧栏顶部 44px 的行里（纵向居中）。
      ...(process.platform === "darwin" && {
        titleBarStyle: "hiddenInset" as const,
        trafficLightPosition: { x: 16, y: 16 },
      }),
      webPreferences: {
        session: desktopSession,
        preload: fileURLToPath(new URL("./preload.cjs", import.meta.url)),
        // 账号服务与本机名（Host 的账号会话）：渲染进程经中继打开其他电脑时连这个服务，兑换 grant 时自报这台电脑的名字（SIGO-167）。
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
    // 每个窗口一个本机主人会话：独立的接管范围，关窗后它的查看流随 lifetime 断开。
    window = { view, lifetime, companion: companionClient.session() };
    // 不开新窗口；终端里点的网页、邮件链接交给系统浏览器。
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
      // 窗口关了就没有聚焦的终端。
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
  // 关掉所有窗口不退出：Companion 继续在线。所有平台都能从托盘（macOS 菜单栏）找回窗口或退出，macOS 另可从 Dock 找回。
  app.on("window-all-closed", () => undefined);
  // 账号状态可能要等账号服务回应，先按「重启中」画出托盘，马上用实际状态刷新。
  tray = new SigoTray(
    { kind: "restarting" },
    {
      open: showWindow,
      quit: () => app.quit(),
    },
  );
  void refreshTray();
  app.once("will-quit", stopPresence);
  // 开机启动时不开窗口：只有 Companion 在后台；从 Dock 或托盘再打开工作台。
  if (!launchedAtLogin(process.argv)) openWindow();
}
