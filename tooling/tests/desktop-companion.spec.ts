import { mkdtempSync, rmSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";

import { expect, test, type ElectronApplication } from "@playwright/test";

import { fakeGitHub } from "../../apps/relay/test/fake-github.ts";
import { routeGitHub, startAccountSite, type AccountSite } from "./account-fixture.ts";
import { runCompanion } from "./companion-fixture.ts";
import {
  answerQuitDialog,
  clickTray,
  launchDesktop,
  quitDialogs,
  signInDesktop,
  trayLabels,
  trayStatus,
} from "./desktop-fixture.ts";

// 桌面内置 Companion：登录走 @better-auth/electron（系统浏览器由测试替身走完，GitHub 由夹具扮演），
// 登录后这台电脑出现在 Web「我的电脑」并在线；关窗后 Companion 仍在线，退出 App 后它停止、电脑转为离线。
// 托盘（SIGO-69）：第一行显示 Companion 状态；在线时从托盘、应用菜单或 app.quit() 退出都要确认，
// 取消后 App 与 Companion 照常运行。
// 托盘菜单由 desktop-tray-probe.cjs 记下，确认框由夹具替身回答，不弹原生对话框。

let site: AccountSite | undefined;
let root: string | undefined;
let app: ElectronApplication | undefined;
let cli: ReturnType<typeof runCompanion> | undefined;

test.afterEach(async () => {
  await cli?.stop();
  await app?.close();
  await site?.dispose();
  if (root) rmSync(root, { recursive: true, force: true });
  cli = undefined;
  app = undefined;
  site = undefined;
  root = undefined;
});

/** 主进程里托管 Companion 的 utility process。 */
function companionPids(electron: ElectronApplication) {
  return electron.evaluate(({ app: electronApp }) =>
    electronApp
      .getAppMetrics()
      .filter((metric) => metric.type === "Utility" && metric.name === "Sigo Companion")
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

/** Click "Quit Sigo" in the tray and wait for the app to exit. */
async function quitFromTray(electron: ElectronApplication) {
  const closed = electron.waitForEvent("close");
  await clickTray(electron, "Quit Sigo");
  await closed;
}

test("Desktop sign-in lists computer online in Web, stays online after window close, and stops Companion after tray quit confirmation @desktop", async ({
  page,
}) => {
  test.skip(process.env.SIGO_TEST_DESKTOP !== "1", "需要可运行 Electron 的图形会话。");
  test.setTimeout(120_000);
  root = mkdtempSync("/tmp/hbdc-");
  const github = fakeGitHub();
  site = await startAccountSite({ github });
  const { service } = site;

  app = await launchDesktop(root, service.origin);
  const window = await app.firstWindow({ timeout: 10_000 });
  const account = window.getByRole("region", { name: "Account" });
  // Tray menu: status line, Open Sigo, separator, Quit Sigo; signed out initially.
  await expect
    .poll(() => trayLabels(app!))
    .toEqual(["Signed out", "Open Sigo", "---", "Quit Sigo"]);
  await signInDesktop(app, window, service, github);
  await expect(account).toContainText("Ada Lovelace");
  await expect(account).toContainText("end-to-end encrypted");

  // 同一 GitHub 账号在 Web 登录，「我的电脑」里出现这台桌面且在线。
  await routeGitHub(page, github);
  await page.goto(site.entry);
  await page.getByRole("button", { name: "Continue with GitHub" }).click();
  const row = page.getByRole("listitem", { name: hostname() });
  await expect(row).toContainText(/Online · \d+ ms/, { timeout: 20_000 });

  const [companion] = await companionPids(app);
  expect(companion).toBeDefined();
  await window.close();
  // After closing the window, app and Companion stay alive and tray shows "Online".
  await expect.poll(() => trayStatus(app!)).toBe("Online");
  await page.waitForTimeout(11_000);
  expect(alive(companion!)).toBe(true);
  await page.reload();
  await expect(row).toContainText(/Online · \d+ ms/, { timeout: 20_000 });

  // Simulate Companion crash: tray shows "Restarting Companion", then returns to "Online".
  process.kill(companion!, "SIGKILL");
  await expect.poll(() => trayStatus(app!), { intervals: [50] }).toBe("Restarting Companion");
  await expect.poll(() => trayStatus(app!), { timeout: 20_000 }).toBe("Online");
  const [restarted] = await companionPids(app);
  expect(restarted).toBeDefined();
  expect(restarted).not.toBe(companion);
  await page.reload();
  await expect(row).toContainText(/Online · \d+ ms/, { timeout: 20_000 });

  // Quitting from tray while online requires confirmation; canceling keeps app and Companion alive.
  await answerQuitDialog(app, "cancel");
  await clickTray(app, "Quit Sigo");
  await expect.poll(async () => (await quitDialogs(app!)).length).toBe(1);
  const [prompt] = await quitDialogs(app);
  expect(`${prompt?.message} ${prompt?.detail}`).toContain(
    "Your phone will not be able to connect to this computer after quitting.",
  );
  await page.waitForTimeout(1_000);
  expect(alive(restarted!)).toBe(true);
  expect(await trayStatus(app)).toBe("Online");

  // Quitting outside tray (app menu, Dock, Cmd+Q) also confirms first; canceling keeps running.
  await app.evaluate(({ app: electronApp }) => electronApp.quit());
  await expect.poll(async () => (await quitDialogs(app!)).length).toBe(2);
  await page.waitForTimeout(1_000);
  expect(alive(restarted!)).toBe(true);
  expect(await trayStatus(app)).toBe("Online");
  // macOS 的 Cmd+Q、应用菜单「退出」与 Dock「退出」都是向 NSApp 发 terminate:，也走同一个关口。
  if (process.platform === "darwin") {
    await app.evaluate(({ Menu }) => Menu.sendActionToFirstResponder("terminate:"));
    await expect.poll(async () => (await quitDialogs(app!)).length).toBe(3);
    await page.waitForTimeout(1_000);
    expect(alive(restarted!)).toBe(true);
  }

  // 确认退出：App 退出、Companion 停止，Web 上这台电脑转为离线。
  await answerQuitDialog(app, "quit");
  await quitFromTray(app);
  app = undefined;
  expect(alive(restarted!)).toBe(false);
  await expect(row).toContainText("Offline", { timeout: 20_000 });
});

test("CLI Companion running first shows external holder in tray, and tray quit skips confirmation when signed out @desktop", async () => {
  test.skip(process.env.SIGO_TEST_DESKTOP !== "1", "需要可运行 Electron 的图形会话。");
  test.setTimeout(90_000);
  root = mkdtempSync("/tmp/hbdc-");
  site = await startAccountSite({ github: fakeGitHub() });

  // 与桌面夹具同一套隔离目录：命令行 Companion 先拿到状态目录。
  cli = runCompanion({
    PATH: process.env.PATH,
    HOME: root,
    XDG_RUNTIME_DIR: root,
    XDG_CONFIG_HOME: root,
    XDG_STATE_HOME: root,
    XDG_DATA_HOME: root,
    XDG_CACHE_HOME: root,
    SIGO_STATE_DIR: join(root, "state"),
    SIGO_PORT: "0",
  });
  await cli.origin;

  app = await launchDesktop(root, site.service.origin);
  await expect.poll(() => trayStatus(app!)).toBe("Companion running via CLI");
  expect(await companionPids(app)).toEqual([]);

  // After CLI exits, desktop takes over hosting and shows "Signed out" in the tray.
  await cli.stop();
  cli = undefined;
  await expect.poll(() => trayStatus(app!), { timeout: 15_000 }).toBe("Signed out");

  // 不在线：退出不弹确认，直接退出（显式让替身点「取消」，弹了就退不出去）。
  await answerQuitDialog(app, "cancel");
  await quitFromTray(app);
  app = undefined;
});
