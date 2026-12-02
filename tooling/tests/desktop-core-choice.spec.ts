import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";

import { expect, test, type ElectronApplication, type Page } from "@playwright/test";

import { fakeGitHub } from "../../apps/relay/test/fake-github.ts";
import { routeGitHub, startAccountSite, type AccountSite } from "./account-fixture.ts";
import { captureScreen, readProbe, startCore } from "./core-fixture.ts";
import { launchDesktop, signInDesktop } from "./desktop-fixture.ts";
import { seedTerminalKeyboardCalibration } from "./terminal-keyboard-fixture.ts";

// 持久化的 core 选择：桌面本机扫描到两个隔离 core，在「更改」里选一个后，工作台只列这个 core 的终端，
// 托管的 Companion 经中继给 Web 看到的也是它（接管后探针读到同一个进程收到按键）。重启 App 选择仍在；
// 选中的 core 停掉后进入「连不上本机 core」，用「换一个 socket」改选另一个。

let site: AccountSite | undefined;
let root: string | undefined;
let app: ElectronApplication | undefined;
const cores: Awaited<ReturnType<typeof startCore>>[] = [];

test.afterEach(async () => {
  await app?.close();
  await site?.dispose();
  await Promise.allSettled(cores.splice(0).map((core) => core.stop()));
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
      .filter((metric) => metric.type === "Utility" && metric.name === "Sigo Companion")
      .map((metric) => metric.pid),
  );
}

const terminalLink = (page: Page, name: string) => page.getByRole("link", { name, exact: true });
const workbench = "sigo-local://workbench/";

test("桌面换选 core 后工作台与托管 Companion 一起切换，重启后保留 @desktop", async ({ page }) => {
  test.skip(process.env.SIGO_TEST_DESKTOP !== "1", "需要可运行 Electron 的图形会话。");
  test.setTimeout(150_000);
  root = mkdtempSync("/tmp/hbcc-");
  // 桌面的 XDG_RUNTIME_DIR 是 root：两个 core 的 socket 都放在 root/herdr-core 下，由本机扫描发现。
  mkdirSync(join(root, "herdr-core"), { mode: 0o700 });
  const coreA = await startCore(join(root, "a"), "core-a", join(root, "herdr-core", "core-a.sock"));
  cores.push(coreA);
  const coreB = await startCore(join(root, "b"), "core-b", join(root, "herdr-core", "core-b.sock"));
  cores.push(coreB);

  const github = fakeGitHub();
  site = await startAccountSite({ github });
  app = await launchDesktop(root, site.service.origin);
  let window = await app.firstWindow({ timeout: 10_000 });

  // 没选过 core：本机扫描到两个，工作台两个 core 的终端都列出。
  await expect(terminalLink(window, "core-a")).toBeVisible();
  await expect(terminalLink(window, "core-b")).toBeVisible();
  // 工作台不放 core 卡片：本机 core 在设置页「通用」里看和改。
  await expect(window.getByRole("region", { name: "本机 core" })).toHaveCount(0);
  await window.goto(`${workbench}?settings=account`);
  await signInDesktop(app, window, site.service, github);
  await expect(window.getByRole("button", { name: "退出登录" })).toBeVisible();
  await expect(window.getByText("这台电脑还没挂到账号")).toHaveCount(0);
  await window.goto(`${workbench}?settings=general`);
  const local = window.getByRole("region", { name: "本机 core" });
  await expect(local).toContainText("已连上本机 herdr-core");
  await expect(local).toContainText("2 个 core");

  // 「更改」→ 选 core-b：主进程保存选择、通知 Companion 改用新 core（不重启进程）并重新载入工作台。
  const [companionBefore] = await companionPids(app);
  expect(companionBefore).toBeDefined();
  await local.getByRole("button", { name: "更改" }).click();
  const picker = window.getByRole("dialog", { name: "选择 core" });
  await expect(picker.getByRole("listitem", { name: "core-a" })).toContainText("个终端");
  await picker
    .getByRole("listitem", { name: "core-b" })
    .getByRole("button", { name: "使用" })
    .click();
  // 主进程重新载入当前页（设置页），之后回工作台只列 core-b。
  await expect(window.getByRole("region", { name: "本机 core" })).toContainText("core-b");
  await window.goto(workbench);
  await expect(terminalLink(window, "core-b")).toBeVisible();
  await expect(terminalLink(window, "core-a")).toHaveCount(0);
  // 换 core 不重启托管的 Companion：进程号不变。
  expect(await companionPids(app)).toEqual([companionBefore]);

  // 同一账号在 Web 经中继打开这台电脑：托管的 Companion 也只给出 core-b。
  await routeGitHub(page, github);
  // 读画面的钩子要在页面载入前装上（侧栏打开终端是页内导航）。
  const screen = await captureScreen(page);
  // Web 端先按 SIGO-228 预置退出键校准，否则终端输入不接收按键。
  await seedTerminalKeyboardCalibration(page, site.webOrigin);
  await page.goto(site.entry);
  await page.getByRole("button", { name: "使用 GitHub 继续" }).click();
  const row = page.getByRole("listitem", { name: hostname() });
  await expect(row).toContainText("在线", { timeout: 20_000 });
  await row.getByRole("link").click();
  await expect(terminalLink(page, "core-b")).toBeVisible({ timeout: 20_000 });
  await expect(terminalLink(page, "core-a")).toHaveCount(0);

  // 接管 core-b 的终端发一个按键：真实 core 下由探针核对收到按键的进程（pid）就是 core-b 里的那个。
  // Companion 仍是换 core 前的同一个进程。
  const before = coreB.monitor ? await readProbe(coreB.monitor) : undefined;
  await terminalLink(page, "core-b").click();
  await page.getByRole("region", { name: "终端画面" }).press("Enter");
  await page.keyboard.type("a");
  await page.keyboard.press("Enter");
  await expect.poll(screen).toContain("KEYS[610d]");
  if (coreB.monitor && coreA.monitor && before) {
    const after = await readProbe(coreB.monitor);
    expect(after).toMatchObject({ pid: before.pid, keys: "610d" });
    expect((await readProbe(coreA.monitor)).keys).toBe("");
    console.log("中继接管落到的探针", { pid: after.pid, keys: after.keys });
  }
  expect(await companionPids(app)).toEqual([companionBefore]);

  // 重启 App：选择保存在状态目录里，仍然只列 core-b。
  await app.close();
  app = await launchDesktop(root, site.service.origin);
  window = await app.firstWindow({ timeout: 10_000 });
  await expect(terminalLink(window, "core-b")).toBeVisible();
  await expect(terminalLink(window, "core-a")).toHaveCount(0);
  await window.goto(`${workbench}?settings=general`);
  await expect(window.getByRole("region", { name: "本机 core" })).toContainText("core-b");
  await window.goto(workbench);

  // 选中的 core 停了：不悄悄回到扫描结果，而是「连不上本机 core」，用「换一个 socket」改选 core-a。
  await coreB.stop();
  cores.splice(cores.indexOf(coreB), 1);
  await window.reload();
  const lost = window.getByRole("region", { name: "连不上本机 core" });
  await expect(lost.getByRole("alert")).toContainText("core-b.sock 没有响应");
  await expect(terminalLink(window, "core-a")).toHaveCount(0);
  await lost.getByRole("button", { name: "换一个 socket" }).click();
  await window
    .getByRole("dialog", { name: "选择 core" })
    .getByRole("listitem", { name: "core-a" })
    .getByRole("button", { name: "使用" })
    .click();
  await expect(terminalLink(window, "core-a")).toBeVisible();
});
