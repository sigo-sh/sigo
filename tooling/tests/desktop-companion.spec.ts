import { mkdtempSync, rmSync } from "node:fs";
import { hostname } from "node:os";

import { expect, test, type ElectronApplication } from "@playwright/test";

import { fakeGitHub } from "../../apps/relay/test/fake-github.ts";
import { routeGitHub, startAccountSite, type AccountSite } from "./account-fixture.ts";
import { launchDesktop, signInDesktop } from "./desktop-fixture.ts";

// 桌面内置 Companion：登录走 @better-auth/electron（系统浏览器由测试替身走完，GitHub 由夹具扮演），
// 登录后这台电脑出现在 Web「我的电脑」并在线；关窗后 Companion 仍在线，退出 App 后它停止、电脑转为离线。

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

  app = await launchDesktop(root, service.origin);
  const window = await app.firstWindow({ timeout: 10_000 });
  const account = window.getByRole("region", { name: "账号" });
  await signInDesktop(app, window, service, github);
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
