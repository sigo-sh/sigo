import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { fakeGitHub } from "../../apps/relay/test/fake-github.ts";
import { routeGitHub, signInAs, startAccountSite } from "./account-fixture.ts";
import { runCompanion, runLogin, skipLocalOnboarding } from "./companion-fixture.ts";
import { captureScreen, cleanUp, startCore } from "./core-fixture.ts";
import { seedTerminalKeyboardCalibration } from "./terminal-keyboard-fixture.ts";

// SIGO-163：本机工作台页面登录账号，经 Web 的中继客户端打开账号下的其他电脑，并在页面里用设备码把这台电脑
// 挂到账号。两台电脑都是真实的 `sigo start`（各自的状态目录与 core），账号服务与中继是本地 Worker，
// GitHub 由替身扮演。断言外部结果：页面可访问名称、账号服务的「我的电脑」、浏览器发出的请求与 WebSocket、探针 keys。

test.setTimeout(180_000);

function companionEnv(root: string, name: string, socket: string, service?: URL) {
  // 首次启动引导由 local-workbench.spec 验；这里直接进工作台。
  skipLocalOnboarding(join(root, name));
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: root,
    SIGO_STATE_DIR: join(root, name),
    HC_SOCKET: socket,
    SIGO_PORT: "0",
    XDG_RUNTIME_DIR: root,
    XDG_CONFIG_HOME: root,
    XDG_STATE_HOME: root,
    XDG_DATA_HOME: root,
    XDG_CACHE_HOME: root,
  };
  if (service) env.SIGO_SERVICE_ORIGIN = service.origin;
  return env;
}

async function printedUrl(companion: ReturnType<typeof runCompanion>) {
  const origin = await companion.origin;
  let url: URL | undefined;
  await expect
    .poll(() => {
      const match = new RegExp(`^(${origin}/\\?token=\\S+)$`, "m").exec(companion.output());
      url = match?.[1] ? new URL(match[1]) : undefined;
      return url;
    })
    .toBeDefined();
  return url!;
}

/** 页面里保存的账号 Bearer（与 Web 登录后保存的位置相同）。 */
function pageBearer(page: Page, service: URL) {
  return page.evaluate((key) => localStorage.getItem(key), `sigo-account:${service.origin}`);
}

test("local page signs in, opens remote computer over relay, keeps local direct, and links account with device code", async ({
  page,
  browser,
}) => {
  const root = mkdtempSync("/tmp/hb-ll-");
  const github = fakeGitHub();
  const site = await startAccountSite({ github });
  const service = site.service.origin;
  const local = await startCore(join(root, "core-a"), "local-probe");
  const remote = await startCore(join(root, "core-b"), "remote-probe");
  const companionA = runCompanion(companionEnv(root, "state-a", local.socketPath));
  const envB = companionEnv(root, "state-b", remote.socketPath, service);
  let companionB: ReturnType<typeof runCompanion> | undefined;
  const hosted = await browser.newPage();
  try {
    // 浏览器对外的连接：本机电脑只该走同源 `/api`，中继 WebSocket 只开向另一台电脑。
    const sockets: string[] = [];
    page.on("websocket", (socket) => sockets.push(socket.url()));
    const localApi: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.pathname.startsWith("/api/") && url.origin !== service.origin)
        localApi.push(`${url.origin}${url.pathname}`);
    });

    // 1. 打开本机页面（这台电脑还没挂账号，地址带上要用的服务），从「账号与设备」去登录。
    const url = await printedUrl(companionA);
    url.searchParams.set("service", service.origin);
    await page.goto(url.href);
    await expect(page.getByRole("navigation", { name: "Inbox and Spaces" })).toBeVisible({
      timeout: 20_000,
    });
    const localPath = new URL(page.url()).pathname;
    const localId = /^\/computers\/([^/]+)$/.exec(localPath)?.[1];
    expect(localId).toBeTruthy();
    await routeGitHub(page, github);
    await page.getByRole("link", { name: /Account and devices/ }).click();
    await expect(page.getByRole("heading", { name: "Sign in to Sigo" })).toBeVisible();
    await page.getByRole("button", { name: "Continue with GitHub" }).click();
    // OAuth returns to the local origin and restores Account and devices.
    await expect(page.getByRole("heading", { name: "Account and devices" })).toBeVisible({
      timeout: 20_000,
    });
    expect(new URL(page.url()).origin).toBe(url.origin);
    await expect(page.getByRole("region", { name: "Account" })).toContainText("Ada Lovelace");
    const bearer = await pageBearer(page, service);
    expect(bearer).toBeTruthy();

    // 2. Link the second computer via `sigo login` and start Companion.
    await signInAs(hosted, site.service, bearer!);
    const login = runLogin(envB);
    await hosted.goto((await login.verification).href);
    await hosted.getByRole("button", { name: "Confirm sign-in" }).click();
    const linked = await login.exit;
    expect(linked.code, linked.output).toBe(0);
    companionB = runCompanion(envB);
    await companionB.origin;
    const environments = async () => {
      const response = await site.service.fetch("/v1/account/environments", {
        headers: { Authorization: `Bearer ${bearer}` },
      });
      return ((await response.json()) as { environments: { id: string; online: boolean }[] })
        .environments;
    };
    let remoteId = "";
    await expect(async () => {
      const [first] = await environments();
      expect(first?.online).toBe(true);
      remoteId = first!.id;
    }).toPass({ timeout: 20_000 });

    // 3. Link this computer in-page via device code.
    await page.getByRole("button", { name: "Link this computer to account" }).click();
    await expect(page.getByLabel("Device code")).toHaveText(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    await page.getByRole("button", { name: "Confirm link to account" }).click();
    await expect(page.getByText("This computer is linked to this account")).toBeVisible({
      timeout: 20_000,
    });
    await expect(async () => {
      const listed = await environments();
      expect(listed.find(({ id }) => id === localId)?.online).toBe(true);
    }).toPass({ timeout: 20_000 });
    // Hosted Web "My computers" shows both online computers.
    await hosted.goto(site.entry);
    await expect(hosted.getByRole("link", { name: /Open/ })).toHaveCount(2, { timeout: 20_000 });

    // 4. 回到本机工作台：侧栏按电脑分组，另一台电脑经中继读到、在线。
    await page.goto(new URL(localPath, url.origin).href);
    const groups = page.locator('[data-slot="computer-spaces"]');
    await expect(groups).toHaveCount(2, { timeout: 30_000 });
    await expect(groups.nth(1)).toHaveAttribute("data-status", "online", { timeout: 30_000 });

    // 5. 打开另一台电脑的终端：只看时探针没收到字节，首次输入即接管。
    const screen = await captureScreen(page);
    await seedTerminalKeyboardCalibration(page, url.origin);
    await page.goto(new URL(`/computers/${remoteId}`, url.origin).href);
    await page.getByRole("link", { name: "remote-probe" }).click();
    await expect.poll(screen, { timeout: 20_000 }).toContain("KEYS[]");
    expect((await remote.probe()).keys).toBe("");
    const output = page.getByRole("region", { name: "Terminal screen" });
    await output.press("Enter");
    await page.keyboard.type("B");
    await expect.poll(async () => (await remote.probe()).keys).toBe("42");
    expect((await local.probe()).keys).toBe("");

    // 6. 网络核对：本机电脑的目录经同源 `/api/environment/stream` 同步；中继 WebSocket 只开向另一台电脑。
    expect(localApi).toContain(`${url.origin}/api/environment/stream`);
    expect(sockets.length).toBeGreaterThan(0);
    for (const socket of sockets) {
      expect(new URL(socket).origin.replace(/^ws/, "http")).toBe(service.origin);
      expect(socket).toContain(`/v1/environments/${remoteId}/browser`);
      expect(socket).not.toContain(localId!);
    }
  } finally {
    await cleanUp(
      () => hosted.close(),
      () => companionA.stop(),
      async () => companionB?.stop(),
      () => local.stop(),
      () => remote.stop(),
      () => site.dispose(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});
