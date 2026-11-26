import { mkdtempSync, rmSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";

import { expect, test, type ElectronApplication, type Page } from "@playwright/test";

import { fakeGitHub } from "../../apps/relay/test/fake-github.ts";
import { routeGitHub, startAccountSite, type AccountSite } from "./account-fixture.ts";
import { runCompanion, runCompanionToExit, runLogin, runStatus } from "./companion-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";

// SIGO-67：同一个状态目录只运行一个 Companion，桌面识别「已在命令行运行」。
// - 命令行先起：桌面不再起第二个 Companion，「账号与设备」页写明持有者；Web「我的电脑」一直在线。
//   停掉命令行后，桌面在重试间隔内恢复托管，Web 仍在线。
// - 桌面先起：命令行报错退出，`sigo status` 显示持有者是桌面 App。
// 守的回归：两个 Companion 共用环境身份、在中继上互相踢下线；桌面被挡住后要能自己恢复。

let site: AccountSite | undefined;
let root: string | undefined;
let app: ElectronApplication | undefined;
let cli: ReturnType<typeof runCompanion> | undefined;
let login: ReturnType<typeof runLogin> | undefined;

test.afterEach(async () => {
  login?.stop();
  await cli?.stop();
  await app?.close();
  await site?.dispose();
  if (root) rmSync(root, { recursive: true, force: true });
  login = undefined;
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

/** 与桌面夹具同一套隔离目录：命令行 Companion 和桌面读同一个状态目录。 */
function cliEnv(root: string, service?: URL): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH,
    HOME: root,
    XDG_RUNTIME_DIR: root,
    XDG_CONFIG_HOME: root,
    XDG_STATE_HOME: root,
    XDG_DATA_HOME: root,
    XDG_CACHE_HOME: root,
    SIGO_STATE_DIR: join(root, "state"),
    SIGO_PORT: "0",
    ...(service && { SIGO_SERVICE_ORIGIN: service.origin }),
  };
}

async function expectOnline(page: Page) {
  const row = page.getByRole("list", { name: "电脑列表" }).getByRole("listitem");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(hostname());
  await expect(row).toContainText(/在线 · \d+ ms/, { timeout: 20_000 });
}

test("命令行 Companion 先运行：桌面显示「已在命令行运行」不起第二个，命令行退出后桌面接管 @desktop", async ({
  page,
}) => {
  test.skip(process.env.SIGO_TEST_DESKTOP !== "1", "需要可运行 Electron 的图形会话。");
  test.setTimeout(150_000);
  root = mkdtempSync("/tmp/hbdb-");
  const github = fakeGitHub();
  site = await startAccountSite({ github });
  const env = cliEnv(root, site.service.origin);

  // 命令行挂到账号并起守护进程，Web「我的电脑」里这台电脑在线。
  await routeGitHub(page, github);
  login = runLogin(env);
  await page.goto((await login.verification).href);
  await page.getByRole("button", { name: "使用 GitHub 继续" }).click();
  await page.getByRole("button", { name: "确认登录" }).click();
  const linked = await login.exit;
  expect(linked.code, linked.output).toBe(0);
  cli = runCompanion(env);
  await cli.origin;
  await page.getByRole("link", { name: "查看我的电脑" }).click();
  await expectOnline(page);

  // 起桌面（同一个状态目录）：「账号与设备」页写明命令行 Companion 和它的进程号。
  app = await launchDesktop(root, site.service.origin);
  const window = await app.firstWindow({ timeout: 10_000 });
  await window.getByRole("link", { name: "账号与设备" }).click();
  const hosting = window.getByRole("region", { name: "Companion" });
  await expect(hosting).toContainText("Companion 已在命令行运行");
  await expect(hosting).toContainText(`进程 ${cli.pid}`);

  // 只有命令行这一个 Companion：桌面不留托管进程，锁仍归命令行；Web 每次刷新都在线，不来回跳。
  for (let sample = 0; sample < 3; sample++) {
    expect(await companionPids(app)).toEqual([]);
    expect(runStatus(env).output).toContain(`Companion 正在运行：命令行（进程 ${cli.pid}，`);
    await page.reload();
    await expectOnline(page);
    await page.waitForTimeout(1_000);
  }
  await expect(hosting).toContainText("Companion 已在命令行运行");

  // 停掉命令行：桌面在重试间隔内恢复托管，锁归桌面，Web 仍在线。
  await cli.stop();
  cli = undefined;
  await expect(hosting).toContainText("Companion 正在运行", { timeout: 25_000 });
  const [desktopCompanion] = await companionPids(app);
  expect(desktopCompanion).toBeDefined();
  expect(runStatus(env).output).toContain(
    `Companion 正在运行：桌面 App（进程 ${desktopCompanion}，`,
  );
  await expect(async () => {
    await page.reload();
    await expectOnline(page);
  }).toPass({ timeout: 30_000 });
});

test("桌面先托管 Companion：命令行报错退出，sigo status 显示持有者是桌面 App @desktop", async () => {
  test.skip(process.env.SIGO_TEST_DESKTOP !== "1", "需要可运行 Electron 的图形会话。");
  test.setTimeout(60_000);
  root = mkdtempSync("/tmp/hbdb-");
  // 不需要账号服务：给一个连不上的地址，桌面照常托管 Companion。
  app = await launchDesktop(root, new URL("http://127.0.0.1:9"));
  const window = await app.firstWindow({ timeout: 10_000 });
  await window.getByRole("link", { name: "账号与设备" }).click();
  await expect(window.getByRole("region", { name: "Companion" })).toContainText(
    "Companion 正在运行",
  );
  const [desktopCompanion] = await companionPids(app);
  expect(desktopCompanion).toBeDefined();

  const env = cliEnv(root);
  const second = runCompanionToExit(env);
  expect(second.code).not.toBe(0);
  expect(second.output).toContain(
    `这台电脑上已有 Companion 在运行：桌面 App（进程 ${desktopCompanion}，`,
  );
  expect(runStatus(env).output).toContain(
    `Companion 正在运行：桌面 App（进程 ${desktopCompanion}，`,
  );
  // 命令行被挡下后，桌面托管不受影响。
  expect(await companionPids(app)).toEqual([desktopCompanion]);
});
