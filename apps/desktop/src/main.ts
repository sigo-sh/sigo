import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { DESKTOP_PROTOCOL } from "@sigo/accounts/contract";
import { coreSocketSource, environmentName, loadEnvironmentId } from "@sigo/environment/server";
import type { ShortcutId } from "@sigo/keymap";
import { isRelayId, readRelayOrigin } from "@sigo/relay/contract";
import { listTerminals } from "@sigo/terminals/server";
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
import { CompanionHost } from "./companion-host.ts";
import { desktopFocusSchema, deviceActionSchema } from "./companion-messages.ts";
import { CoreChoice } from "./core-choice.ts";
import { CoreLog } from "./core-log.ts";
import { watchPresence } from "./desktop-presence.ts";
import { externalLinkTarget } from "./external-links.ts";
import { LocalWorkbench, refuse } from "./local-workbench.ts";
import { launchedAtLogin, LoginItem } from "./login-item.ts";
import { Onboarding } from "./onboarding.ts";
import { QuitGuard } from "./quit-guard.ts";
import { RemoteComputers } from "./remote-computers.ts";
import { installAppMenu, interceptShortcuts, shortcutChannel } from "./shortcuts.ts";
import { SigoTray, trayStatus } from "./tray.ts";
import { WorkbenchAssets } from "./workbench-assets.ts";
import { isApiPath } from "./workbench-paths.ts";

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
const focusChannel = "workbench-focus";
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
  let window: { view: BrowserWindow; lifetime: AbortController; id: string } | undefined;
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
      },
    },
  );
  companion.start();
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
  // 工作台和托管的 Companion 取 core 的来源相同：HC_SOCKET → 保存的选择 → 本机扫描。
  // 工作台直连 core：接管或放下时经宿主通道告诉同机 Companion，经它查看的设备显示「这台电脑」在操作。
  const local = new LocalWorkbench({
    coreSource: coreSocketSource(stateDirectory),
    environmentId,
    stateDirectory,
    control: {
      onLeaseChange: ({ coreId, address }, held) =>
        companion.setComputerControl({ coreId, address, held }),
      // 在场投影：工作台在看的终端告诉 Companion，经它查看的设备看到「这台电脑正在查看」。
      onViewersChange: ({ coreId, address }, viewers) =>
        companion.setComputerViewers({ coreId, address, viewers }),
    },
  });
  const { coreSessions, terminalControl } = local;
  // 反方向：设备经 Companion 接管时，工作台收回自己的操作权，控制胶囊写出设备名。
  companion.followDeviceControl(({ coreId, address, holder }) =>
    terminalControl.setDeviceControl({ coreId, address }, holder),
  );
  // 设备经 Companion 查看的终端：工作台标签栏写「iPhone 正在查看」。
  companion.followDeviceViewers(({ coreId, address, viewers }) =>
    terminalControl.setRemoteViewers({ coreId, address }, viewers),
  );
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
    if (!isApiPath(url.pathname))
      return request.method === "GET" ? assets.serve(url.pathname) : refuse(405);
    // 本机接口与经中继转发的另一台电脑（ADR-0011）。
    return local.serve(request, current, (id, path, body, signal) =>
      remoteComputers.request(id, path, body, signal),
    );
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
  ipcMain.handle(directoryChannel, async (event) => {
    assertWorkbench(event);
    try {
      const directory = await listTerminals(coreSessions, environmentId);
      coreLog.connected(
        await coreSessions.sockets(),
        // 目录里也列已结束的终端（窗格要显示退出码）；日志只数运行中的。
        directory.cores.reduce(
          (sum, core) => sum + core.terminals.filter(({ state }) => state === "live").length,
          0,
        ),
      );
      return directory;
    } catch (error) {
      // 日志只是辅助：读不到来源时按「没找到 socket」记，不掩盖原来的错误。
      coreLog.unreachable(await coreSessions.sockets().catch(() => []), error);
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

  // 接力：工作台报告最后聚焦的终端，主进程盖上聚焦起点转给托管的 Companion；电脑离开状态来自 powerMonitor。
  let focusKey = "null";
  function setFocus(terminal: { coreId: string; address: string } | null) {
    const key = JSON.stringify(terminal && [terminal.coreId, terminal.address]);
    if (key === focusKey) return;
    focusKey = key;
    companion.setDesktopFocus({ terminal, since: Date.now() });
  }
  ipcMain.handle(focusChannel, (event, terminal: unknown) => {
    assertWorkbench(event);
    const parsed = desktopFocusSchema.shape.terminal.safeParse(terminal);
    if (!parsed.success) throw new Error("Invalid focus report.");
    setFocus(parsed.data);
  });
  // watchPresence 起步时按 powerMonitor 的实际空闲 / 锁屏状态报一次，之后只报翻转。Companion 据此
  // 区分「有桌面且在场」与「命令行宿主、没人看」，决定已完成要不要推（只在离开电脑时提醒）。
  const stopPresence = watchPresence((presence) => companion.setDesktopPresence(presence));

  // 换 core：写入选择后通知托管的 Companion 丢掉旧 core 的流、下次连接重新取来源（不重启进程，中继不断），
  // 再重新载入工作台。
  const coreChoice = new CoreChoice(stateDirectory, () => {
    companion.switchCore();
    local.agents.refresh();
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
    window = { view, lifetime, id: randomUUID() };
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
      setFocus(null);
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
  app.once("will-quit", () => {
    stopPresence();
    local.close();
  });
  // 开机启动时不开窗口：只有 Companion 在后台；从 Dock 或托盘再打开工作台。
  if (!launchedAtLogin(process.argv)) openWindow();
}
