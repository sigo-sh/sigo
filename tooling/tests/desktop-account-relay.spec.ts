import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type ElectronApplication } from "@playwright/test";

import { fakeGitHub } from "../../apps/relay/test/fake-github.ts";
import { startAccountSite, type AccountSite } from "./account-fixture.ts";
import { runCompanion } from "./companion-fixture.ts";
import { launchDesktop, signInDesktop, skipOnboarding } from "./desktop-fixture.ts";

// SIGO-158 review S1：桌面登录后经 Companion API 挂账号（与本机页面、`sigo login` 同一实现），不再由主进程直写环境
// 链接再发宿主消息让托管子进程重连中继。所以桌面不托管 Companion 的两种情况下，挂上账号后服务这台电脑的 Companion
// 也立即接入中继：
// - 命令行 Companion 先在运行（桌面处于 external）；
// - `pnpm dev:desktop`（开发模式不托管 Companion，页面取自开发服务器；这里用命令行 Companion 的本机页面充当）。
// 观测点是账号服务给出的「我的电脑」：这台电脑的 `online` 来自中继上的实际连接，不是桌面自己算的。

let site: AccountSite | undefined;
let root: string | undefined;
let app: ElectronApplication | undefined;
let cli: ReturnType<typeof runCompanion> | undefined;

test.afterEach(async () => {
  await app?.close();
  await cli?.stop();
  await site?.dispose();
  if (root) rmSync(root, { recursive: true, force: true });
  app = undefined;
  cli = undefined;
  site = undefined;
  root = undefined;
});

/** 与桌面夹具同一套隔离目录：命令行 Companion 和桌面读同一个状态目录。 */
function cliEnv(root: string, service: URL): NodeJS.ProcessEnv {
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
    SIGO_SERVICE_ORIGIN: service.origin,
  };
}

/** 渲染进程经 Host 接口读「我的电脑」里这台电脑；未登录或还没挂上时为 undefined。 */
async function selfEnvironment(app: ElectronApplication) {
  const [window] = app.windows();
  if (!window) return undefined;
  const listed = (await window.evaluate(() =>
    Reflect.get(globalThis, "desktopWorkbench").environments(),
  )) as { environments: { self: boolean; online: boolean }[] } | undefined;
  return listed?.environments.find((environment) => environment.self);
}

async function startCli() {
  root = mkdtempSync("/tmp/hbar-");
  skipOnboarding(root);
  const github = fakeGitHub();
  site = await startAccountSite({ github });
  cli = runCompanion(cliEnv(root, site.service.origin));
  const origin = await cli.origin;
  return { root, github, site, origin };
}

for (const mode of ["external", "dev"] as const) {
  test(`desktop without managed Companion (${mode === "external" ? "CLI running first" : "pnpm dev:desktop"}) links account on sign-in and connects Companion to relay immediately @desktop`, async () => {
    test.skip(
      process.env.SIGO_TEST_DESKTOP !== "1",
      "Requires a graphical session able to run Electron.",
    );
    test.setTimeout(120_000);
    const { root, github, site, origin } = await startCli();
    app = await launchDesktop(root, site.service.origin, {
      ...(mode === "dev" && {
        env: { SIGO_DEV_WEB_ORIGIN: origin, SIGO_DEV_USER_DATA: join(root, "desktop") },
      }),
    });
    const window = await app.firstWindow({ timeout: 10_000 });
    await window.goto(new URL("/?settings=account", window.url()).href);
    const account = window.getByRole("region", { name: "Account" });
    await expect(account.getByRole("button", { name: "Continue with GitHub" })).toBeVisible({
      timeout: 20_000,
    });

    await signInDesktop(app, window, site.service, github);
    await expect(account).toContainText("Ada Lovelace");
    await expect(account.getByRole("alert")).toHaveCount(0);
    // 挂上即接入：不等命令行 Companion 重启或自己的重连周期。
    await expect
      .poll(async () => (await selfEnvironment(app!))?.online, { timeout: 15_000 })
      .toBe(true);
  });
}
