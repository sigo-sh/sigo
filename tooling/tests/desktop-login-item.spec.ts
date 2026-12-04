import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type ElectronApplication, type Page } from "@playwright/test";

import { fakeGitHub } from "../../apps/relay/test/fake-github.ts";
import { startAccountSite, type AccountSite } from "./account-fixture.ts";
import { launchDesktop, signInDesktop } from "./desktop-fixture.ts";

// 「通用」设置里的「开机时在后台启动 Sigo」（SIGO-65）：用户没碰过开关时随账号走（登录开、退出关），
// 手动改过之后以用户为准；开机启动时只在后台运行 Companion，不打开窗口。
// 写入值用 Electron 的 getLoginItemSettings() 读回（夹具把系统登录项换成内存替身，不改这台机器）；Linux 上桌面
// 写的是 XDG autostart 条目（夹具把 XDG_CONFIG_HOME 指到隔离目录），按条目在不在读回。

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

const workbench = "sigo-local://workbench/";

function openAtLogin(electron: ElectronApplication) {
  if (process.platform === "linux")
    return Promise.resolve(existsSync(join(root ?? "", "autostart", "sigo.desktop")));
  return electron.evaluate(
    ({ app: electronApp }) => electronApp.getLoginItemSettings().openAtLogin,
  );
}

async function signOut(window: Page) {
  await window.goto(`${workbench}?settings=account`);
  const account = window.getByRole("region", { name: "Account" });
  await account.getByRole("button", { name: "Sign out" }).click();
  await expect(account.getByRole("button", { name: "Continue with GitHub" })).toBeVisible();
}

test("start at login follows account state by default (on at sign-in, off at sign-out) and respects manual overrides thereafter @desktop", async () => {
  test.skip(
    process.env.SIGO_TEST_DESKTOP !== "1",
    "Requires a graphical session able to run Electron.",
  );
  test.setTimeout(90_000);
  root = mkdtempSync("/tmp/hbdl-");
  const github = fakeGitHub();
  site = await startAccountSite({ github });
  const { service } = site;

  app = await launchDesktop(root, service.origin);
  const window = await app.firstWindow({ timeout: 10_000 });
  const electron = app;
  expect(await openAtLogin(electron)).toBe(false);

  // 登录后默认开启；「通用」页的开关显示同一个值。
  await signInDesktop(electron, window, service, github);
  await expect(window.getByRole("region", { name: "Account" })).toContainText("Ada Lovelace");
  await expect.poll(() => openAtLogin(electron)).toBe(true);
  await window.goto(`${workbench}?settings=general`);
  const loginSwitch = window.getByRole("switch", { name: "Start Sigo in the background at login" });
  await expect(loginSwitch).toBeChecked();

  // 退出登录后默认关闭。
  await signOut(window);
  await expect.poll(() => openAtLogin(electron)).toBe(false);

  // 再登录又开启；用户手动关闭后，退出再登录仍是关闭。
  await window.goto(workbench);
  await signInDesktop(electron, window, service, github);
  await expect.poll(() => openAtLogin(electron)).toBe(true);
  await window.goto(`${workbench}?settings=general`);
  await loginSwitch.click();
  await expect(loginSwitch).not.toBeChecked();
  await expect.poll(() => openAtLogin(electron)).toBe(false);
  await signOut(window);
  await window.goto(workbench);
  await signInDesktop(electron, window, service, github);
  await expect(window.getByRole("region", { name: "Account" })).toContainText("Ada Lovelace");
  expect(await openAtLogin(electron)).toBe(false);

  // 手动打开后退出登录，仍是开启。
  await window.goto(`${workbench}?settings=general`);
  await loginSwitch.click();
  await expect(loginSwitch).toBeChecked();
  await expect.poll(() => openAtLogin(electron)).toBe(true);
  await signOut(window);
  expect(await openAtLogin(electron)).toBe(true);

  // 渲染进程送来非布尔值：主进程回一个稳定的错误，不把校验细节经 IPC 带回，登录项不变。
  const rejected = await window.evaluate(() =>
    Reflect.get(window, "desktopWorkbench")
      .loginItem.set("yes")
      .then(
        () => "accepted",
        (error: unknown) => String(error),
      ),
  );
  expect(rejected).toContain("Invalid login item setting.");
  expect(rejected).not.toMatch(/expected|invalid_type|ZodError/);
  expect(await openAtLogin(electron)).toBe(true);
});

test("start at login runs Companion in the background without opening a window until Dock activation @desktop", async () => {
  test.skip(
    process.env.SIGO_TEST_DESKTOP !== "1",
    "Requires a graphical session able to run Electron.",
  );
  test.setTimeout(60_000);
  root = mkdtempSync("/tmp/hbdl-");
  site = await startAccountSite({ github: fakeGitHub() });

  // 登录项启动时带 --hidden（Windows 与 Linux 的登录项参数；macOS 另看 wasOpenedAtLogin）。
  app = await launchDesktop(root, site.service.origin, { args: ["--hidden"] });
  const electron = app;
  // 主进程在同一轮里注册 activate 并决定是否开窗：监听器出现即启动完成。
  await expect
    .poll(
      () => electron.evaluate(({ app: electronApp }) => electronApp.listenerCount("activate") > 0),
      { timeout: 15_000 },
    )
    .toBe(true);
  await expect
    .poll(() =>
      electron.evaluate(({ app: electronApp }) =>
        electronApp
          .getAppMetrics()
          .some((metric) => metric.type === "Utility" && metric.name === "Sigo Companion"),
      ),
    )
    .toBe(true);
  expect(electron.windows()).toHaveLength(0);
  expect(await electron.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(
    0,
  );

  await electron.evaluate(({ app: electronApp }) => {
    electronApp.emit("activate");
  });
  const window = await electron.firstWindow({ timeout: 10_000 });
  await expect(
    window.getByLabel("Footer").getByRole("link", { name: /Account and devices/ }),
  ).toBeVisible();
});
