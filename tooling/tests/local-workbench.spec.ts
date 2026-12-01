import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { runCompanion, runSigo, skipLocalOnboarding } from "./companion-fixture.ts";
import { captureScreen, cleanUp, layoutRpc, startCore, type FixtureAgent } from "./core-fixture.ts";

// SIGO-160：`sigo start` 在 127.0.0.1 上提供本机工作台（ADR-0014）。浏览器打开它打印的带一次性 token 的地址，
// 不需要账号就以本机主人身份看到这台电脑的终端、Spaces 与 Inbox，首次输入即接管。
// 断言外部结果：页面可访问名称、浏览器 cookie、探针 keys / grid；不读 Companion 内部状态。

test.setTimeout(120_000);

const hc = process.env.SIGO_TEST_HC;
const PROBE = "local-probe";
/** 夹具 t7 上报的 Agent 状态：Inbox 里出现这一条。真实 core 的探针不上报 Agent 状态。 */
const AGENT: FixtureAgent = { state: "done", createdMs: 1_000, statusMs: 2_000, turn: 1 };

/** 一个 `sigo start`：独立的状态目录，连给定的 core。默认记下引导已走完；`firstLaunch` 时按空目录来。 */
function companionEnv(
  root: string,
  name: string,
  socket: string,
  { firstLaunch = false } = {},
): NodeJS.ProcessEnv {
  if (!firstLaunch) skipLocalOnboarding(join(root, name));
  return {
    PATH: process.env.PATH,
    HOME: root,
    SIGO_STATE_DIR: join(root, name),
    HC_SOCKET: socket,
    XDG_RUNTIME_DIR: root,
    XDG_CONFIG_HOME: root,
    XDG_STATE_HOME: root,
    XDG_DATA_HOME: root,
    XDG_CACHE_HOME: root,
  };
}

/** `sigo start` 打印的本机工作台地址（带一次性 token）。 */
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

/** 本机工作台已认证：侧栏有 Inbox 与 Spaces，这台电脑在线。 */
async function expectWorkbench(page: Page) {
  const sidebar = page.getByRole("navigation", { name: "Inbox 与 Spaces" });
  await expect(sidebar).toBeVisible({ timeout: 20_000 });
  await expect(sidebar.getByRole("button", { name: "Inbox" })).toBeVisible();
  await expect(sidebar.getByRole("button", { name: "Spaces" })).toBeVisible();
  await expect(page.getByRole("contentinfo", { name: "状态栏" })).toContainText("1 台电脑在线");
}

/** 页面以本机主人身份经同源 `/api` 读终端目录（cookie 由浏览器带上），找到探针 t7 的终端地址。 */
async function probePath(page: Page) {
  const directory = (await page.evaluate(async () => {
    const response = await fetch("/api/terminals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    return response.json();
  })) as {
    environmentId: string;
    cores: { coreId: string; terminals: { address: string; name: string }[] }[];
  };
  const core = directory.cores.find(({ terminals }) =>
    terminals.some(({ address, name }) => address === "t7" && name === PROBE),
  );
  expect(core).toBeDefined();
  return `/computers/${directory.environmentId}/terminals/${core!.coreId}/t7`;
}

test("sigo start 打印本机地址：不登录看到终端、Spaces、Inbox，首次输入即接管，token 清出地址栏，刷新仍已认证", async ({
  page,
}) => {
  const root = mkdtempSync("/tmp/hb-local-");
  const core = await startCore(join(root, "core"), PROBE, undefined, hc ? {} : { agent: AGENT });
  let companion: ReturnType<typeof runCompanion> | undefined;
  try {
    // 已完成分组只展示在共享布局中有窗格的根 Agent。
    if (!hc) {
      const seeded = await layoutRpc(core.socketPath, "doc.set", {
        version: 0,
        value: {
          spaces: [
            {
              id: "sp-local",
              name: "本机探针",
              folder: "",
              tabs: [
                {
                  id: "tab-local",
                  name: "探针",
                  root: { id: "pane-local", type: "block", content: { terminal: "t7" } },
                },
              ],
            },
          ],
        },
      });
      expect(seeded.result).toEqual({ version: 1 });
    }
    companion = runCompanion(companionEnv(root, "state", core.socketPath));
    const url = await printedUrl(companion);
    const screen = await captureScreen(page);
    const controls: { cols: number; rows: number }[] = [];
    await page.route("**/api/terminal/control", async (route) => {
      const body = JSON.parse(route.request().postDataBuffer()?.toString() ?? "{}") as {
        grid: { cols: number; rows: number };
      };
      controls.push(body.grid);
      await route.continue();
    });
    // 本机页面不经设备证明：没有挑战、没有 grant。
    const deviceRequests: string[] = [];
    page.on("request", (request) => {
      const { pathname } = new URL(request.url());
      if (["/api/challenge", "/api/grant", "/api/connect"].includes(pathname))
        deviceRequests.push(pathname);
    });

    await page.goto(url.href);
    await expectWorkbench(page);
    // token 已从地址栏清掉，地址是本机电脑的工作台。
    expect(new URL(page.url()).searchParams.has("token")).toBe(false);
    expect(new URL(page.url()).pathname).toMatch(/^\/computers\/[A-Za-z0-9_-]+$/);
    // 本机主人 cookie：HttpOnly、SameSite=Strict、Path=/，名字带实例标识。
    const cookies = await page.context().cookies(url.origin);
    expect(cookies).toEqual([
      expect.objectContaining({
        name: expect.stringMatching(/^sigo_local_[0-9a-f]{24}$/),
        httpOnly: true,
        sameSite: "Strict",
        path: "/",
        secure: false,
      }),
    ]);
    // Inbox 里有探针（夹具上报 Agent 状态「已完成」）。
    if (!hc)
      await expect(
        page
          .getByRole("navigation", { name: "Inbox 与 Spaces" })
          .getByRole("button", { name: /已完成 1/ }),
      ).toBeVisible();

    // 打开终端：先只看，探针没收到字节；首次输入即接管，按本页尺寸改 PTY。
    await page.goto(new URL(await probePath(page), url.origin).href);
    await expect.poll(screen).toContain("KEYS[]");
    expect((await core.probe()).keys).toBe("");
    const output = page.getByRole("region", { name: "终端画面" });
    await output.press("Enter");
    await page.keyboard.type("A");
    await expect.poll(async () => (await core.probe()).keys).toBe("41");
    await expect.poll(screen).toContain("KEYS[41]");
    expect(controls).toHaveLength(1);
    const [grid] = controls;
    await expect.poll(async () => (await core.probe()).grid).toEqual([grid?.cols, grid?.rows]);
    expect(deviceRequests).toEqual([]);

    // 刷新：cookie 仍有效，回到同一终端。
    await page.reload();
    await expect.poll(screen).toContain("KEYS[41]");
    await expect(page.getByRole("heading", { name: "需要重新打开本机工作台" })).toHaveCount(0);
  } finally {
    await cleanUp(
      () => companion?.stop(),
      () => core.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

test("Companion 重启后旧 cookie 失效，页面提示重新打开；sigo open 给出新地址，旧 token 不能再用", async ({
  page,
}) => {
  const root = mkdtempSync("/tmp/hb-local-");
  const core = await startCore(join(root, "core"), PROBE, undefined, hc ? {} : { agent: AGENT });
  const env = companionEnv(root, "state", core.socketPath);
  let companion = runCompanion(env);
  try {
    const first = await printedUrl(companion);
    await page.goto(first.href);
    await expectWorkbench(page);
    const workbench = page.url();

    // 同一个 token 第二次打开：兑换失败，页面提示重新打开。
    const reuse = await page.context().browser()!.newContext();
    try {
      const again = await reuse.newPage();
      await again.goto(first.href);
      await expect(again.getByRole("heading", { name: "需要重新打开本机工作台" })).toBeVisible({
        timeout: 20_000,
      });
    } finally {
      await reuse.close();
    }

    // 停掉 Companion 后 sigo open 说明没在运行。
    await companion.stop();
    const stopped = runSigo(env, "open", "--print");
    expect(stopped.code).toBe(1);
    expect(stopped.output).toContain("Companion 没有在运行");

    // 同一状态目录重启（端口不同）：旧 cookie 不再被认。
    companion = runCompanion(env);
    const restarted = await printedUrl(companion);
    await page.goto(new URL(new URL(workbench).pathname, restarted.origin).href);
    await expect(page.getByRole("heading", { name: "需要重新打开本机工作台" })).toBeVisible({
      timeout: 20_000,
    });

    // sigo open 现签 token：打开后恢复。
    const opened = runSigo(env, "open", "--print");
    expect(opened.code).toBe(0);
    const href = /^(http:\/\/127\.0\.0\.1:\d+\/\?token=\S+)$/m.exec(opened.output)?.[1];
    expect(href).toBeDefined();
    expect(new URL(href!).origin).toBe(restarted.origin);
    await page.goto(href!);
    await expectWorkbench(page);
    expect(new URL(page.url()).searchParams.has("token")).toBe(false);
  } finally {
    await cleanUp(
      () => companion.stop(),
      () => core.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

test("同一浏览器里两个本机实例（同主机名、不同端口）：登录态互不覆盖，各自刷新后仍已认证", async ({
  page,
}) => {
  const root = mkdtempSync("/tmp/hb-local-");
  const core = await startCore(join(root, "core"), PROBE, undefined, hc ? {} : { agent: AGENT });
  const a = runCompanion(companionEnv(root, "state-a", core.socketPath));
  const b = runCompanion(companionEnv(root, "state-b", core.socketPath));
  try {
    const [urlA, urlB] = await Promise.all([printedUrl(a), printedUrl(b)]);
    expect(urlA.origin).not.toBe(urlB.origin);
    const other = await page.context().newPage();
    await page.goto(urlA.href);
    await expectWorkbench(page);
    await other.goto(urlB.href);
    await expectWorkbench(other);

    // 两个 cookie 都在（cookie 不按端口隔离，名字不同才不会互相覆盖）。
    const names = (await page.context().cookies("http://127.0.0.1")).map(({ name }) => name);
    expect(names.filter((name) => name.startsWith("sigo_local_"))).toHaveLength(2);

    for (const tab of [page, other]) {
      await tab.reload();
      await expectWorkbench(tab);
      await expect(tab.getByRole("heading", { name: "需要重新打开本机工作台" })).toHaveCount(0);
    }
  } finally {
    await cleanUp(
      () => a.stop(),
      () => b.stop(),
      () => core.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});
