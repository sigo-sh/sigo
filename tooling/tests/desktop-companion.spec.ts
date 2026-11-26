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

/** 从托盘点「退出 Sigo」并等 App 退出。 */
async function quitFromTray(electron: ElectronApplication) {
  const closed = electron.waitForEvent("close");
  await clickTray(electron, "退出 Sigo");
  await closed;
}

test("桌面登录后这台电脑出现在 Web「我的电脑」，关窗后仍在线，托盘确认退出后 Companion 停止 @desktop", async ({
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
  const account = window.getByRole("region", { name: "账号" });
  // 托盘菜单：状态行、打开、分隔线、退出；没登录时状态是「未登录」。
  await expect.poll(() => trayLabels(app!)).toEqual(["未登录", "打开 Sigo", "---", "退出 Sigo"]);
  await signInDesktop(app, window, service, github);
  await expect(account).toContainText("Ada Lovelace");
  await expect(account).toContainText("端到端加密");

  // 同一 GitHub 账号在 Web 登录，「我的电脑」里出现这台桌面且在线。
  await routeGitHub(page, github);
  await page.goto(site.entry);
  await page.getByRole("button", { name: "使用 GitHub 继续" }).click();
  const row = page.getByRole("listitem", { name: hostname() });
  await expect(row).toContainText(/在线 · \d+ ms/, { timeout: 20_000 });

  const [companion] = await companionPids(app);
  expect(companion).toBeDefined();
  await window.close();
  // 关窗后 App 与 Companion 都还在，托盘显示「在线」；等过一次 Web 刷新周期仍在线。
  await expect.poll(() => trayStatus(app!)).toBe("在线");
  await page.waitForTimeout(11_000);
  expect(alive(companion!)).toBe(true);
  await page.reload();
  await expect(row).toContainText(/在线 · \d+ ms/, { timeout: 20_000 });

  // 模拟 Companion 崩溃：托盘先显示「重启中」，退避重启后回到「在线」，Web 仍能看到在线。
  process.kill(companion!, "SIGKILL");
  await expect.poll(() => trayStatus(app!), { intervals: [50] }).toBe("Companion 重启中");
  await expect.poll(() => trayStatus(app!), { timeout: 20_000 }).toBe("在线");
  const [restarted] = await companionPids(app);
  expect(restarted).toBeDefined();
  expect(restarted).not.toBe(companion);
  await page.reload();
  await expect(row).toContainText(/在线 · \d+ ms/, { timeout: 20_000 });

  // 在线时从托盘退出要确认；取消后 App 和 Companion 都继续运行。
  await answerQuitDialog(app, "cancel");
  await clickTray(app, "退出 Sigo");
  await expect.poll(async () => (await quitDialogs(app!)).length).toBe(1);
  const [prompt] = await quitDialogs(app);
  expect(`${prompt?.message} ${prompt?.detail}`).toContain("退出后手机将无法连接这台电脑");
  await page.waitForTimeout(1_000);
  expect(alive(restarted!)).toBe(true);
  expect(await trayStatus(app)).toBe("在线");

  // 不经托盘的退出（应用菜单、Dock、Cmd+Q 都调 app.quit()）同样先确认；取消后照常运行。
  await app.evaluate(({ app: electronApp }) => electronApp.quit());
  await expect.poll(async () => (await quitDialogs(app!)).length).toBe(2);
  await page.waitForTimeout(1_000);
  expect(alive(restarted!)).toBe(true);
  expect(await trayStatus(app)).toBe("在线");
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
  await expect(row).toContainText("离线", { timeout: 20_000 });
});

test("命令行 Companion 先运行时托盘显示「已在命令行运行」，未登录时从托盘退出不确认 @desktop", async () => {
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
  await expect.poll(() => trayStatus(app!)).toBe("Companion 已在命令行运行");
  expect(await companionPids(app)).toEqual([]);

  // 命令行退出后桌面在重试间隔内接管，没登录账号，托盘显示「未登录」。
  await cli.stop();
  cli = undefined;
  await expect.poll(() => trayStatus(app!), { timeout: 25_000 }).toBe("未登录");

  // 不在线：退出不弹确认，直接退出（显式让替身点「取消」，弹了就退不出去）。
  await answerQuitDialog(app, "cancel");
  await quitFromTray(app);
  app = undefined;
});
