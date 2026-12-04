import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";

import { expect, test, type ElectronApplication, type Page } from "@playwright/test";

import { fakeGitHub } from "../../apps/relay/test/fake-github.ts";
import { routeGitHub, startAccountSite, type AccountSite } from "./account-fixture.ts";
import { runCompanion, runCompanionToExit, runLogin, runStatus } from "./companion-fixture.ts";
import { startCore } from "./core-fixture.ts";
import { launchDesktop, trayStatus } from "./desktop-fixture.ts";

// SIGO-164：一台电脑一个环境服务（ADR-0014），命令行与桌面两种启动方式共存。
// - 命令行先起：桌面不起第二个 Companion，作为客户端经本机凭据连上命令行的那个，工作台照常查看与输入；
//   托盘和「账号与设备」页写「Companion 由命令行运行」；Web「我的电脑」一直在线（只有一条中继连接，不互相踢）。
//   停掉命令行后桌面接手托管，窗格自动重连回原终端，输入照常落到探针，Web 仍在线。
// - 桌面先起：命令行报错退出，`sigo status` 显示持有者是桌面 App。

let site: AccountSite | undefined;
let root: string | undefined;
let app: ElectronApplication | undefined;
let cli: ReturnType<typeof runCompanion> | undefined;
let login: ReturnType<typeof runLogin> | undefined;
let core: Awaited<ReturnType<typeof startCore>> | undefined;

test.afterEach(async () => {
  login?.stop();
  await cli?.stop();
  await app?.close();
  await core?.stop();
  await site?.dispose();
  if (root) rmSync(root, { recursive: true, force: true });
  login = undefined;
  cli = undefined;
  app = undefined;
  core = undefined;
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

/** 主进程至今 fork 过几次 utility process（托盘探针记下）。 */
function utilityForks(electron: ElectronApplication) {
  return electron.evaluate(() => Reflect.get(globalThis, "sigoUtilityForks") as number);
}

/** 与桌面夹具同一套隔离目录：命令行 Companion 和桌面读同一个状态目录、扫描同一个 core 目录。 */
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
  const row = page.getByRole("list", { name: "Computers" }).getByRole("listitem");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(hostname());
  await expect(row).toContainText(/Online · \d+ ms/, { timeout: 20_000 });
}

function hex(text: string) {
  return Buffer.from(text).toString("hex");
}

/** 桌面窗口经协议读目录，拼出探针终端页的路径（本机环境 id + core id）。 */
async function probePath(window: Page) {
  let path: string | undefined;
  await expect(async () => {
    const directory = (await window.evaluate(async () => {
      const response = await fetch("/api/terminals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      return response.json();
    })) as { environmentId: string; cores: { coreId: string; terminals: { address: string }[] }[] };
    const found = directory.cores.find(({ terminals }) =>
      terminals.some(({ address }) => address === "t7"),
    );
    expect(found).toBeDefined();
    path = `/computers/${directory.environmentId}/terminals/${found!.coreId}/t7`;
  }).toPass({ timeout: 20_000 });
  return path!;
}

/** 在当前终端页点进画面后输入，直到探针读到这段字节（首次输入即接管；断开重连期间重试）。 */
async function typeUntilProbed(window: Page, text: string) {
  await expect
    .poll(
      async () => {
        await window.getByRole("region", { name: "Terminal screen" }).press("Enter");
        await window.keyboard.type(text);
        return (await core!.probe()).keys;
      },
      { timeout: 30_000, intervals: [1_000] },
    )
    .toContain(hex(text));
}

test("CLI Companion running first: desktop connects to it, then takes over hosting after CLI exits @desktop", async ({
  page,
}) => {
  test.skip(process.env.SIGO_TEST_DESKTOP !== "1", "需要可运行 Electron 的图形会话。");
  test.setTimeout(180_000);
  root = mkdtempSync("/tmp/hbdb-");
  // 探针终端放在桌面与命令行都会扫描的 `$XDG_RUNTIME_DIR/herdr-core/` 下。
  mkdirSync(join(root, "herdr-core"), { mode: 0o700 });
  core = await startCore(join(root, "core"), "cli-probe", join(root, "herdr-core", "default.sock"));
  const github = fakeGitHub();
  site = await startAccountSite({ github });
  const env = cliEnv(root, site.service.origin);

  // 命令行挂到账号并起守护进程，Web「我的电脑」里这台电脑在线。
  await routeGitHub(page, github);
  login = runLogin(env);
  await page.goto((await login.verification).href);
  await page.getByRole("button", { name: "Continue with GitHub" }).click();
  await page.getByRole("button", { name: "Confirm sign-in" }).click();
  const linked = await login.exit;
  expect(linked.code, linked.output).toBe(0);
  cli = runCompanion(env);
  await cli.origin;
  await page.getByRole("link", { name: "View my computers" }).click();
  await expectOnline(page);

  // 起桌面（同一个状态目录）：先经本机凭据确认命令行的 Companion 在服务，不起子进程去抢锁；
  // 工作台经它打开探针终端，输入落到探针。
  app = await launchDesktop(root, site.service.origin);
  const window = await app.firstWindow({ timeout: 10_000 });
  const path = await probePath(window);
  expect(await utilityForks(app)).toBe(0);
  await window.evaluate((target) => {
    history.pushState(null, "", target);
    dispatchEvent(new PopStateEvent("popstate"));
  }, path);
  await expect(window.getByRole("region", { name: "Terminal screen" })).toBeVisible({
    timeout: 20_000,
  });
  await typeUntilProbed(window, "A");

  // Tray and settings show Companion running via CLI with its PID.
  await expect.poll(() => trayStatus(app!)).toBe("Companion running via CLI");
  await window.evaluate(() => Reflect.set(globalThis, "sigoCliMarker", true));
  await window.getByRole("link", { name: "Account and devices" }).click();
  const hosting = window.getByRole("region", { name: "Companion" });
  await expect(hosting).toContainText("Companion is running from the CLI");
  await expect(hosting).toContainText(`PID ${cli.pid}`);

  // Single Companion throughout: desktop never forks a host, lock stays with CLI.
  for (let sample = 0; sample < 3; sample++) {
    expect(await companionPids(app)).toEqual([]);
    expect(await utilityForks(app)).toBe(0);
    expect(runStatus(env).output).toContain(`Companion is running: CLI (PID ${cli.pid},`);
    await page.reload();
    await expectOnline(page);
    await page.waitForTimeout(1_000);
  }

  // Return to terminal, stop CLI: desktop takes over hosting and reconnects without reload.
  await window.goBack();
  await expect(window.getByRole("region", { name: "Terminal screen" })).toBeVisible();
  await cli.stop();
  cli = undefined;
  await expect.poll(() => companionPids(app!), { timeout: 15_000 }).toHaveLength(1);
  const [desktopCompanion] = await companionPids(app);
  await expect
    .poll(() => runStatus(env).output, { timeout: 15_000 })
    .toContain(`Companion is running: Desktop app (PID ${desktopCompanion},`);
  await typeUntilProbed(window, "B");
  expect(await window.evaluate(() => Reflect.get(globalThis, "sigoCliMarker"))).toBe(true);
  expect(new URL(window.url()).pathname).toBe(path);
  await expect(window.getByRole("region", { name: "Can't reach local core" })).toHaveCount(0);
  await expect
    .poll(() => trayStatus(app!), { timeout: 15_000 })
    .not.toBe("Companion running via CLI");
  await expect(async () => {
    await page.reload();
    await expectOnline(page);
  }).toPass({ timeout: 30_000 });
});

test("Desktop hosts Companion first: CLI exits with error and sigo status reports Desktop app holder @desktop", async () => {
  test.skip(process.env.SIGO_TEST_DESKTOP !== "1", "需要可运行 Electron 的图形会话。");
  test.setTimeout(60_000);
  root = mkdtempSync("/tmp/hbdb-");
  // 不需要账号服务：给一个连不上的地址，桌面照常托管 Companion。
  app = await launchDesktop(root, new URL("http://127.0.0.1:9"));
  const window = await app.firstWindow({ timeout: 10_000 });
  await window.getByRole("link", { name: "Account and devices" }).click();
  await expect(window.getByRole("region", { name: "Companion" })).toContainText(
    "Companion is running",
  );
  const [desktopCompanion] = await companionPids(app);
  expect(desktopCompanion).toBeDefined();

  const env = cliEnv(root);
  const second = runCompanionToExit(env);
  expect(second.code).not.toBe(0);
  expect(second.output).toContain(
    `Companion is already running on this computer: Desktop app (PID ${desktopCompanion},`,
  );
  expect(runStatus(env).output).toContain(
    `Companion is running: Desktop app (PID ${desktopCompanion},`,
  );
  // 命令行被挡下后，桌面托管不受影响。
  expect(await companionPids(app)).toEqual([desktopCompanion]);
});
