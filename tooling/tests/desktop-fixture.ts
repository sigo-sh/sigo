import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { _electron, expect, type ElectronApplication, type Page } from "@playwright/test";

import { followDesktopSignIn } from "../../apps/relay/test/desktop.ts";
import type { fakeGitHub } from "../../apps/relay/test/fake-github.ts";
import type { TestService } from "../../apps/relay/test/service.ts";

// 桌面 App 夹具：隔离 HOME/XDG/状态目录启动 Electron，系统浏览器由替身记录，登录深链由测试直接投递。

const desktop = fileURLToPath(new URL("../../apps/desktop/", import.meta.url));

/** 用隔离目录启动桌面；`root` 下放 Electron 配置与环境状态目录（`state`）。`args` 追加到启动参数。 */
export async function launchDesktop(root: string, service: URL, args: readonly string[] = []) {
  const app = await _electron.launch({
    executablePath: execFileSync(process.execPath, ["-p", 'require("electron")'], {
      cwd: desktop,
      encoding: "utf8",
    }).trim(),
    // 模拟钥匙串：会话加密落盘不碰系统钥匙串。
    args: [desktop, `--user-data-dir=${join(root, "desktop")}`, "--use-mock-keychain", ...args],
    env: {
      HOME: root,
      PATH: process.env.PATH ?? "",
      XDG_RUNTIME_DIR: root,
      XDG_CONFIG_HOME: root,
      XDG_STATE_HOME: root,
      XDG_DATA_HOME: root,
      XDG_CACHE_HOME: root,
      SIGO_STATE_DIR: join(root, "state"),
      SIGO_SERVICE_ORIGIN: service.origin,
    },
    timeout: 10_000,
  });
  // 替身系统浏览器：记下桌面要打开的登录地址；不改系统的深链处理程序。
  await app.evaluate(({ app: electronApp, shell }) => {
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
  });
  return app;
}

/** 在「账号」区域点 GitHub 登录，替浏览器走完授权，把深链交回桌面。 */
export async function signInDesktop(
  app: ElectronApplication,
  window: Page,
  service: TestService,
  github: ReturnType<typeof fakeGitHub>,
) {
  const account = window.getByRole("region", { name: "账号" });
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
