import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { _electron, expect, type ElectronApplication, type Page } from "@playwright/test";

import { followDesktopSignIn } from "../../apps/relay/test/desktop.ts";
import type { fakeGitHub } from "../../apps/relay/test/fake-github.ts";
import type { TestService } from "../../apps/relay/test/service.ts";
import { skipLocalOnboarding } from "./companion-fixture.ts";

// 桌面 App 夹具：隔离 HOME/XDG/状态目录启动 Electron，系统浏览器由替身记录，登录深链由测试直接投递。

const desktop = fileURLToPath(new URL("../../apps/desktop/", import.meta.url));
const trayProbe = fileURLToPath(new URL("./desktop-tray-probe.cjs", import.meta.url));

/**
 * 记下首次启动引导已走完（完成标记在环境状态目录 `root/state`，桌面与本机浏览器共用）：只验工作台的用例直接进工作台。
 * 引导本身由 desktop-core-lost.spec 与 local-workbench.spec 从空目录验。
 */
export function skipOnboarding(root: string) {
  skipLocalOnboarding(join(root, "state"));
}

/** 本机离线时的账号服务与中继：指向关闭的端口，并让 Node 的 fetch 也走一个连不上的代理，不碰真实网络。 */
const offline = {
  SIGO_RELAY_ORIGIN: "https://127.0.0.1:1",
  NODE_USE_ENV_PROXY: "1",
  HTTP_PROXY: "http://127.0.0.1:1",
};

export interface LaunchOptions {
  /** 追加到 Electron 启动参数。 */
  args?: readonly string[];
  /** 为 true 时不预置「引导已走完」，按 userData 里的实际状态来。 */
  firstLaunch?: boolean;
  /** 覆盖或补充隔离环境变量（例如带 GIT_* 的 core 环境）。 */
  env?: Record<string, string | undefined>;
}

/**
 * 所有桌面用例的统一入口：用隔离目录启动 Electron，`root` 下放 Electron 配置（`desktop`）与环境状态目录（`state`），
 * HOME 与 XDG 目录都指向 `root`。给了 `service` 时连本地账号服务；不给时按离线本机启动（中继与代理都指向关闭的端口）。
 * 默认跳过首次启动引导；`firstLaunch` 为 true 时按 userData 里的实际状态来。
 */
export async function launchDesktop(
  root: string,
  service?: URL,
  { args = [], firstLaunch = false, env = {} }: LaunchOptions = {},
) {
  if (!firstLaunch) skipOnboarding(root);
  const app = await _electron.launch({
    executablePath: execFileSync(process.execPath, ["-p", 'require("electron")'], {
      cwd: desktop,
      encoding: "utf8",
    }).trim(),
    // 模拟钥匙串：会话加密落盘不碰系统钥匙串。
    // 托盘探针要在桌面入口之前加载，才能记下启动时创建的托盘菜单。
    args: [
      "-r",
      trayProbe,
      desktop,
      `--user-data-dir=${join(root, "desktop")}`,
      "--use-mock-keychain",
      ...args,
    ],
    env: Object.fromEntries(
      Object.entries({
        HOME: root,
        PATH: process.env.PATH ?? "",
        XDG_RUNTIME_DIR: root,
        XDG_CONFIG_HOME: root,
        XDG_STATE_HOME: root,
        XDG_DATA_HOME: root,
        XDG_CACHE_HOME: root,
        SIGO_STATE_DIR: join(root, "state"),
        ...(service ? { SIGO_SERVICE_ORIGIN: service.origin } : offline),
        ...env,
      }).filter((entry): entry is [string, string] => entry[1] !== undefined),
    ),
    timeout: 10_000,
  });
  // 替身系统浏览器：记下桌面要打开的登录地址；不改系统的深链处理程序。
  await app.evaluate(({ app: electronApp, dialog, shell }) => {
    const opened: string[] = [];
    Reflect.set(globalThis, "openedUrls", opened);
    shell.openExternal = (url) => {
      opened.push(url);
      return Promise.resolve();
    };
    electronApp.setAsDefaultProtocolClient = () => true;
    // 替身系统登录项：开机启动开关写进内存，不改这台机器的登录项（未打包时登记的是通用 Electron.app）。
    const loginItem = { openAtLogin: false };
    const settings = electronApp.getLoginItemSettings();
    electronApp.setLoginItemSettings = ({ openAtLogin }) => {
      if (openAtLogin !== undefined) loginItem.openAtLogin = openAtLogin;
    };
    electronApp.getLoginItemSettings = () => ({ ...settings, ...loginItem });
    // 替身确认框：不弹原生对话框，记下文案，按 `quitDialogAnswer` 回答（默认点取消，测试要退出时显式放行）。
    const dialogs: unknown[] = [];
    Reflect.set(globalThis, "quitDialogs", dialogs);
    Reflect.set(dialog, "showMessageBox", (...call: unknown[]) => {
      dialogs.push(call.at(-1));
      const answer: unknown = Reflect.get(globalThis, "quitDialogAnswer");
      return Promise.resolve({ response: answer === "quit" ? 0 : 1, checkboxChecked: false });
    });
  });
  // 与 playwright.config 的 reducedMotion 一致：Electron 不吃 `use` 选项，逐个窗口模拟「减少动态效果」，
  // CSS 与 motion 动画都压掉，断言不等动画（ADR-0010）。
  const reduceMotion = (window: Page) =>
    window.emulateMedia({ reducedMotion: "reduce" }).catch(() => undefined);
  app.on("window", (window) => void reduceMotion(window));
  await Promise.all(app.windows().map(reduceMotion));
  // 在线时任何退出都要确认（before-quit 统一拦截），Playwright 的 close() 也走 app.quit()：
  // 收尾关 App 时先让替身点「退出」，免得确认框默认取消把 close() 挂住。App 已退出时没什么可放行的。
  const close = app.close.bind(app);
  app.close = async () => {
    await answerQuitDialog(app, "quit").catch(() => undefined);
    await close();
  };
  if (process.env.SIGO_TEST_TERMINAL_HOST === "on") await switchTerminalHostOn(app);
  return app;
}

/**
 * `SIGO_TEST_TERMINAL_HOST=on` 时整套桌面用例都在终端 Host 开关打开下跑（SIGO-179、SIGO-180 的验收）：
 * 每个页面加载前写开关，只写一次（记下已写过），用例自己关掉开关（desktop-terminal-host 比对开关两态）后不再改回；
 * 已经打开的窗口写好后重载一次（开机启动这类不开窗口的用例没有窗口，只靠加载前写）。开关随 SIGO-183 删除。
 */
async function switchTerminalHostOn(app: ElectronApplication) {
  const seed = () => {
    if (localStorage.getItem("sigo:test:terminal-host-seeded")) return;
    localStorage.setItem("sigo:test:terminal-host-seeded", "1");
    localStorage.setItem("sigo:debug:terminal-host", "on");
  };
  await app.context().addInitScript(seed);
  for (const window of app.windows()) {
    await window.waitForLoadState("domcontentloaded");
    if (await window.evaluate(() => localStorage.getItem("sigo:test:terminal-host-seeded")))
      continue;
    await window.evaluate(seed);
    await window.reload();
  }
}

/** 在「账号」区域点 GitHub 登录，替浏览器走完授权，把深链交回桌面。 */
export async function signInDesktop(
  app: ElectronApplication,
  window: Page,
  service: TestService,
  github: ReturnType<typeof fakeGitHub>,
) {
  // 工作台不再放账号卡片；账号区域在设置页「账号与设备」。已经在这一页时直接用。
  let account = window.getByRole("region", { name: "账号" });
  if ((await account.count()) === 0) {
    await window.goto(new URL("/?settings=account", window.url()).href);
    account = window.getByRole("region", { name: "账号" });
  }
  await account.getByRole("button", { name: "使用 GitHub 继续" }).click();
  await expect(account).toContainText("在浏览器中完成登录");
  const opened = await app.evaluate(() => Reflect.get(globalThis, "openedUrls") as string[]);
  const signInUrl = opened.at(-1);
  expect(signInUrl).toBeDefined();
  const { deepLink } = await followDesktopSignIn(service, github, signInUrl!);
  await app.evaluate(({ app: electronApp }, link) => {
    electronApp.emit("open-url", { preventDefault() {} }, link);
  }, deepLink);
}

/** 托盘菜单各项的文字（第一行是状态）；托盘还没建好时为空。 */
export function trayLabels(app: ElectronApplication) {
  return app.evaluate(() => {
    const menu: unknown = Reflect.get(globalThis, "sigoTrayMenu");
    if (!(menu instanceof Object) || !("items" in menu) || !Array.isArray(menu.items)) return [];
    return menu.items.map((item: { label: string; type: string }) =>
      item.type === "separator" ? "---" : item.label,
    );
  });
}

/** 托盘状态行。 */
export async function trayStatus(app: ElectronApplication) {
  return (await trayLabels(app))[0];
}

/** 点托盘菜单项（模拟用户在托盘里点）。 */
export function clickTray(app: ElectronApplication, label: string) {
  return app.evaluate((_electron, wanted) => {
    const menu = Reflect.get(globalThis, "sigoTrayMenu") as Electron.Menu;
    const item = menu.items.find((candidate) => candidate.label === wanted);
    if (!item) throw new Error(`托盘里没有「${wanted}」。`);
    item.click();
  }, label);
}

/** 退出确认框下一次的回答：`quit` 点「退出」，`cancel` 点「取消」。 */
export function answerQuitDialog(app: ElectronApplication, answer: "quit" | "cancel") {
  return app.evaluate((_electron, value) => {
    Reflect.set(globalThis, "quitDialogAnswer", value);
  }, answer);
}

/** 弹过的退出确认框（`showMessageBox` 的选项）。 */
export function quitDialogs(app: ElectronApplication) {
  return app.evaluate(
    () => Reflect.get(globalThis, "quitDialogs") as { message: string; detail?: string }[],
  );
}
