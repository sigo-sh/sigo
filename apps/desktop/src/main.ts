import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { DESKTOP_PROTOCOL } from "@sigo/accounts/contract";
import { environmentName, loadEnvironmentId, resolveCoreSource } from "@sigo/environment/server";
import type { ShortcutId } from "@sigo/keymap";
import { isRelayId, readRelayOrigin } from "@sigo/relay/contract";
import { terminalDirectorySchema, type HandoffPresence } from "@sigo/terminals/contract";
import {
  app,
  BrowserWindow,
  ipcMain,
  protocol,
  safeStorage,
  session,
  shell,
  type IpcMainInvokeEvent,
} from "electron";

import { DesktopAccount } from "./account.ts";
import { AddPhone } from "./add-phone.ts";
import { CompanionClient, type OwnerSession } from "./companion-client.ts";
import { CompanionHost } from "./companion-host.ts";
import { deviceActionSchema } from "./companion-messages.ts";
import { CoreChoice } from "./core-choice.ts";
import { CoreLog } from "./core-log.ts";
import { watchPresence } from "./desktop-presence.ts";
import { readDevWorkbench, serveDevPage } from "./dev-workbench.ts";
import { externalLinkTarget } from "./external-links.ts";
import { launchedAtLogin, LoginItem } from "./login-item.ts";
import { Onboarding } from "./onboarding.ts";
import { QuitGuard } from "./quit-guard.ts";
import { RemoteComputers } from "./remote-computers.ts";
import { installAppMenu, interceptShortcuts, shortcutChannel } from "./shortcuts.ts";
import { SigoTray, trayStatus } from "./tray.ts";
import { WorkbenchAssets } from "./workbench-assets.ts";
import { isApiPath } from "./workbench-paths.ts";
import { refuse, serveWorkbenchApi } from "./workbench-protocol.ts";

const scheme = "sigo-local";
const host = "workbench";
const workbenchUrl = `${scheme}://${host}/`;
const directoryChannel = "discover-local-environment";
const accountChannels = {
  state: "account-state",
  signIn: "account-sign-in",
  cancel: "account-cancel-sign-in",
  signOut: "account-sign-out",
  environments: "account-environments",
  changed: "account-changed",
} as const;
const devicesChannels = {
  request: "devices-request",
  changed: "devices-changed",
} as const;
const companionChannels = {
  state: "companion-state",
  changed: "companion-changed",
} as const;
const coreChannels = {
  state: "core-state",
  select: "core-select",
  log: "core-log",
} as const;
const onboardingChannels = {
  state: "onboarding-state",
  complete: "onboarding-complete",
} as const;
const loginItemChannels = {
  state: "login-item-state",
  set: "login-item-set",
  changed: "login-item-changed",
} as const;
const retryComputerChannel = "remote-computer-retry";
const addPhoneChannels = {
  start: "add-phone-start",
  status: "add-phone-status",
  stop: "add-phone-stop",
} as const;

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

async function start() {
  const stateDirectory = process.env.SIGO_STATE_DIR || join(homedir(), ".sigo");
  const environmentId = loadEnvironmentId(stateDirectory);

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
  // Companion 在 utility process 里常驻：关窗后仍在线，退出 App 时先让它优雅停止。
  const companion = new CompanionHost(
    fileURLToPath(new URL("./companion-process.js", import.meta.url)),
    {
      onDevicesChange: () => window?.view.webContents.send(devicesChannels.changed),
      onStateChange: () => {
        window?.view.webContents.send(companionChannels.changed);
        void refreshTray();
        // Companion 重启后不记得桌面的离开状态：按最近一次重新报告（窗口自己补报焦点）。
        if (companion.state.state === "running" && presence) reportPresence(presence);
      },
    },
  );
  // 一台电脑一个环境服务（ADR-0014）：工作台窗口与主进程都是 Companion 的本机主人客户端，主进程不持有环境状态。
  // 命令行的 Companion 挡住托管时，同一个状态目录上它在服务，照样经本机凭据连它。
  const companionClient = new CompanionClient({
    stateDirectory,
    // 开发模式由 `pnpm dev` 起好的 Companion 服务这个状态目录：直接连，不等托管状态。
    whenServing: (signal) => (dev ? Promise.resolve() : companion.whenServing(signal)),
  });
  /** 主进程自己的上报（目录读取的连接日志、电脑离开状态、关窗清焦点）用的会话。 */
  const hostSession = companionClient.session();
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
  // 开发模式不托管第二个 Companion：它会和开发入口的 Companion 抢状态目录（开发 Companion 重启的间隙）。
  if (!dev) companion.start();
  // 所有退出路径（托盘、应用菜单、Dock、Cmd+Q）：在线时先确认，再停掉 Companion 放行。
  const quitGuard = new QuitGuard({
    needsConfirmation: () => tray?.status.kind === "online",
    beforeExit: () => companion.stop(),
  });

  // 开机启动开关：用户没改过时随账号走，登录开、退出关。
  const loginItem = new LoginItem({
    onChange: () => window?.view.webContents.send(loginItemChannels.changed),
  });
  const account = new DesktopAccount({
    service: readRelayOrigin(process.env.SIGO_SERVICE_ORIGIN),
    stateDirectory,
    environmentId,
    onLinked: () => companion.refreshRelay(),
    onChange: () => {
      // 退出或换账号：丢掉各电脑的 AccessSession，下次按新账号重新接入。
      if (!account.signedIn) remoteComputers.reset();
      loginItem.followAccount(account.signedIn);
      window?.view.webContents.send(accountChannels.changed);
      void refreshTray();
    },
  });
  // 账号下其他电脑（SIGO-112）：主进程持各电脑的设备钥，经中继转发工作台的只读汇总与查看请求。
  const remoteComputers = new RemoteComputers({
    account,
    directory: app.getPath("userData"),
    vault: {
      available: () => safeStorage.isEncryptionAvailable(),
      encrypt: (text) => safeStorage.encryptString(text),
      decrypt: (data) => safeStorage.decryptString(data),
    },
    label: { name: environmentName(), kind: "computer" },
  });
  loginItem.followAccount(account.signedIn);
  deliverDeepLink = (url) => void account.handleDeepLink(url);
  for (const url of deepLinks.splice(0)) deliverDeepLink(url);
  // 静态资源由协议 handler 直接从 web 产物目录返回（ADR-0011）。
  const assets = new WorkbenchAssets(
    dirname(fileURLToPath(import.meta.resolve("@sigo/web/assets"))),
  );

  const desktopSession = session.fromPartition("persist:sigo-workbench");
  desktopSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  desktopSession.setPermissionCheckHandler(() => false);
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
      return dev ? serveDevPage(request, dev.webOrigin) : assets.serve(url.pathname);
    }
    // 本机接口转给 Companion，另一台电脑经中继转发（ADR-0011、ADR-0014）。
    return serveWorkbenchApi(request, current, {
      environmentId,
      remote: (id, path, body, signal) => remoteComputers.request(id, path, body, signal),
    });
  });

  function assertWorkbench(event: IpcMainInvokeEvent) {
    if (
      !window ||
      event.sender !== window.view.webContents ||
      event.senderFrame !== event.sender.mainFrame ||
      !event.senderFrame ||
      !isWorkbench(event.senderFrame.url)
    )
      throw new Error("Invalid local workbench sender.");
  }
  // 连接日志：工作台读目录的成败（「连不上本机 core」横幅里的「查看连接日志」）。
  const coreLog = new CoreLog();
  // 目录本身来自 Companion（与浏览器同一个 `/api/terminals`）；日志随 SIGO-165 移进 Companion API。
  const coreSockets = () => resolveCoreSource(stateDirectory).then(({ sockets }) => sockets);
  ipcMain.handle(directoryChannel, async (event) => {
    assertWorkbench(event);
    try {
      const directory = terminalDirectorySchema.parse(await hostRequest("/api/terminals", {}));
      coreLog.connected(
        await coreSockets(),
        // 目录里也列已结束的终端（窗格要显示退出码）；日志只数运行中的。
        directory.cores.reduce(
          (sum, core) => sum + core.terminals.filter(({ state }) => state === "live").length,
          0,
        ),
      );
      return directory;
    } catch (error) {
      // 日志只是辅助：读不到来源时按「没找到 socket」记，不掩盖原来的错误。
      coreLog.unreachable(await coreSockets().catch(() => []), error);
      throw error;
    }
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
  // 组头「重试」：忘掉那台电脑的被拒记录和缓存的中继材料，下一次读目录重新接入。
  ipcMain.handle(retryComputerChannel, (event, environmentId: unknown) => {
    assertWorkbench(event);
    if (!isRelayId(environmentId)) throw new Error("Invalid environment id.");
    remoteComputers.retry(environmentId);
  });
  // 设备操作只交给本机 Companion：开关、批准、撤销都写环境本地，不经云端。
  ipcMain.handle(devicesChannels.request, async (event, request: unknown) => {
    assertWorkbench(event);
    const parsed = deviceActionSchema.safeParse(request);
    if (!parsed.success) throw new Error("Invalid device request.");
    const result = await companion.devices(parsed.data);
    if (parsed.data.action !== "list") window?.view.webContents.send(devicesChannels.changed);
    return result;
  });

  // Companion 托管状态：「账号与设备」页显示，被命令行 Companion 挡住时写明持有者。
  ipcMain.handle(companionChannels.state, (event) => {
    assertWorkbench(event);
    return companion.state;
  });

  // 接力：窗口自己经 API 报告最后聚焦的终端；电脑离开状态来自 powerMonitor，由主进程经 API 报告。
  // watchPresence 起步时按实际空闲 / 锁屏状态报一次，之后只报翻转。Companion 据此区分「有桌面且在场」与
  // 「命令行宿主、没人看」，决定已完成要不要推（只在离开电脑时提醒）。
  const stopPresence = watchPresence(reportPresence);

  // 换 core：写入选择后通知托管的 Companion 丢掉旧 core 的流、下次连接重新取来源（不重启进程，中继不断），
  // 再重新载入工作台。
  const coreChoice = new CoreChoice(stateDirectory, () => {
    companion.switchCore();
    window?.view.webContents.reload();
  });
  ipcMain.handle(coreChannels.state, (event) => {
    assertWorkbench(event);
    return coreChoice.state();
  });
  ipcMain.handle(coreChannels.select, async (event, socket: unknown) => {
    assertWorkbench(event);
    const outcome = await coreChoice.select(socket);
    if (outcome === "selected" && typeof socket === "string") coreLog.selected(socket);
    return outcome;
  });
  ipcMain.handle(coreChannels.log, (event) => {
    assertWorkbench(event);
    return coreLog.entries();
  });
  // 首次启动引导：完成标记在 userData，只有工作台窗口能读写。
  const onboarding = new Onboarding(app.getPath("userData"));
  ipcMain.handle(onboardingChannels.state, (event) => {
    assertWorkbench(event);
    return onboarding.state();
  });
  ipcMain.handle(onboardingChannels.complete, (event) => {
    assertWorkbench(event);
    return onboarding.complete();
  });
  ipcMain.handle(loginItemChannels.state, (event) => {
    assertWorkbench(event);
    return loginItem.state();
  });
  ipcMain.handle(loginItemChannels.set, (event, openAtLogin: unknown) => {
    assertWorkbench(event);
    return loginItem.set(openAtLogin);
  });

  // 「添加手机」：ticket 由本机 Companion 签发，登录交接凭据由账号服务签发，二维码内容在主进程拼好。
  const addPhone = new AddPhone(companion, account);
  ipcMain.handle(addPhoneChannels.start, (event) => {
    assertWorkbench(event);
    return addPhone.start();
  });
  ipcMain.handle(addPhoneChannels.status, (event) => {
    assertWorkbench(event);
    return addPhone.status();
  });
  ipcMain.handle(addPhoneChannels.stop, (event) => {
    assertWorkbench(event);
    return addPhone.stop();
  });

  // 统一键位层：菜单点选和截获的按键都只发给当前工作台窗口；没开窗口时先把它打开。
  function dispatchShortcut(id: ShortcutId) {
    if (window) window.view.webContents.send(shortcutChannel, id);
    else showWindow();
  }
  installAppMenu(dispatchShortcut);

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
        // 本机环境 id：工作台按真实 id 打开本机（`/computers/$environmentId`），不设 `local` 特例段。
        additionalArguments: [`--sigo-environment=${environmentId}`],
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
    interceptShortcuts(view.webContents, dispatchShortcut);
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
      // 窗口关了二维码也就不在屏幕上：作废还没用上的码。
      void addPhone.stop();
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
