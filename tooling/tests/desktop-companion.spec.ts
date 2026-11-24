import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { _electron, expect, test, type ElectronApplication } from "@playwright/test";

import { followDesktopSignIn } from "../../apps/relay/test/desktop.ts";
import { fakeGitHub } from "../../apps/relay/test/fake-github.ts";
import { routeGitHub, startAccountSite, type AccountSite } from "./account-fixture.ts";

// 桌面内置 Companion：登录走 @better-auth/electron（系统浏览器由测试替身走完，GitHub 由夹具扮演），
// 登录后这台电脑出现在 Web「我的电脑」并在线；关窗后 Companion 仍在线，退出 App 后它停止、电脑转为离线。

const desktop = fileURLToPath(new URL("../../apps/desktop/", import.meta.url));

let site: AccountSite | undefined;
let root: string | undefined;
let app: ElectronApplication | undefined;

test.afterEach(async () => {
  await app?.close();
  await site?.dispose();
  if (root) rmSync(root, { recursive: true, force: true });
  app = undefined;
  site = undefined;
  root = undefined;
});

/** 主进程里托管 Companion 的 utility process。 */
function companionPids(electron: ElectronApplication) {
  return electron.evaluate(({ app: electronApp }) =>
    electronApp
      .getAppMetrics()
      .filter((metric) => metric.type === "Utility" && metric.name === "Herdbeat Companion")
      .map((metric) => metric.pid),
  );
}

function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test("桌面登录后这台电脑出现在 Web「我的电脑」，关窗后仍在线，退出 App 后 Companion 停止", async ({
  page,
}) => {
  test.skip(process.env.HERDBEAT_TEST_DESKTOP !== "1", "需要可运行 Electron 的图形会话。");
  test.setTimeout(90_000);
  root = mkdtempSync("/tmp/hbdc-");
  const github = fakeGitHub();
  site = await startAccountSite({ github });
  const { service } = site;

  app = await _electron.launch({
    executablePath: execFileSync(process.execPath, ["-p", 'require("electron")'], {
      cwd: desktop,
      encoding: "utf8",
    }).trim(),
    // 模拟钥匙串：会话加密落盘不碰系统钥匙串。
    args: [desktop, `--user-data-dir=${join(root, "desktop")}`, "--use-mock-keychain"],
    env: {
      HOME: root,
      PATH: process.env.PATH ?? "",
      XDG_RUNTIME_DIR: root,
      XDG_CONFIG_HOME: root,
      XDG_STATE_HOME: root,
      XDG_DATA_HOME: root,
      XDG_CACHE_HOME: root,
      HERDBEAT_STATE_DIR: join(root, "state"),
      HERDBEAT_SERVICE_ORIGIN: service.origin.origin,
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
  });
  const window = await app.firstWindow({ timeout: 10_000 });
  const account = window.getByRole("region", { name: "账号" });
  await account.getByRole("button", { name: "使用 GitHub 继续" }).click();
  await expect(account).toContainText("在浏览器中完成登录");
  const [signInUrl] = await app.evaluate(() => Reflect.get(globalThis, "openedUrls") as string[]);
  expect(signInUrl).toBeDefined();
  const { deepLink } = await followDesktopSignIn(service, github, signInUrl!);
  await app.evaluate(({ app: electronApp }, link) => {
    electronApp.emit("open-url", { preventDefault() {} }, link);
  }, deepLink);
  await expect(account).toContainText("已登录 Ada Lovelace");
  await expect(account).toContainText("这台电脑已出现在你所有设备上。");

  // 同一 GitHub 账号在 Web 登录，「我的电脑」里出现这台桌面且在线。
  await routeGitHub(page, github);
  await page.goto(site.entry);
  await page.getByRole("button", { name: "使用 GitHub 继续" }).click();
  const row = page.getByRole("listitem", { name: hostname() });
  await expect(row).toContainText(/在线 · \d+ ms/, { timeout: 20_000 });

  const [companion] = await companionPids(app);
  expect(companion).toBeDefined();
  await window.close();
  // 关窗后 App 与 Companion 都还在；等过一次 Web 刷新周期仍在线。
  await page.waitForTimeout(11_000);
  expect(alive(companion!)).toBe(true);
  await page.reload();
  await expect(row).toContainText(/在线 · \d+ ms/, { timeout: 20_000 });

  await app.close();
  app = undefined;
  expect(alive(companion!)).toBe(false);
  await expect(row).toContainText("离线", { timeout: 20_000 });
});
