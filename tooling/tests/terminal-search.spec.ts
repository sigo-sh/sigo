import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { controlReceiptSchema } from "@sigo/terminals/contract";

import { installApiProbe, takeControlReceiptFromOtherViewer } from "./api-probe.ts";
import { captureScreen, cleanUp, evidenceDir, startCore } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";
import { nativeKey } from "./desktop-keyboard.ts";
import { startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";

const probeName = "terminal-search-probe";
const screenshot = (name: string) => join(evidenceDir("SIGO-239"), name);

function terminal(page: Page) {
  return {
    output: page.getByRole("region", { name: "终端画面" }),
    input: page.getByRole("textbox", { name: "终端输入" }),
    search: page.getByRole("search", { name: "搜索当前终端" }),
    query: page.getByRole("searchbox", { name: "查找终端内容" }),
  };
}

async function checkSearchAxe(search: Locator) {
  const violations = await search.evaluate(async (element) => {
    const { axe } = window as typeof window & {
      axe: { run(context: Element, options: unknown): Promise<{ violations: unknown[] }> };
    };
    return (
      await axe.run(element, {
        runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
      })
    ).violations;
  });
  expect(violations).toEqual([]);
}

test("浏览器在当前终端搜索、循环并恢复输入焦点", async ({ page }) => {
  test.setTimeout(60_000);
  const root = mkdtempSync("/tmp/sigo-terminal-search-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  try {
    // 回环断言使用静止历史；持续输出与代次重置由下方用例单独验证。
    core = await startCore(join(root, "core"), probeName, undefined, { mode: "history-keys" });
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: "light" });
    await page.addInitScript({
      path: createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
    });
    await local.signIn(page);
    const api = await installApiProbe(page);
    const takeCount = async () => (await api.requests("/api/terminal/control")).length;
    await page.goto(local.href);
    await page.getByRole("link", { name: probeName, exact: true }).click();
    const { output, input, search, query } = terminal(page);
    await expect(output.locator("canvas")).toBeVisible();
    const apple = await page.evaluate(() => /Macintosh/.test(navigator.userAgent));
    const open = apple ? "Meta+f" : "Control+Shift+f";

    await page.getByRole("button", { name: "跳转到终端或 Space" }).click();
    const ordinary = page.getByRole("dialog", { name: "命令面板" }).getByRole("combobox");
    await expect(ordinary).toBeFocused();
    await ordinary.press(open);
    await expect(search).toHaveCount(0);
    await expect(ordinary).toBeFocused();
    await ordinary.press("Escape");

    await output.press(open);
    await expect(search).toHaveCount(0);
    await expect(output).toBeFocused();

    await output.press("Enter");
    await expect(input).toBeFocused();
    await expect.poll(takeCount).toBeGreaterThan(0);
    const before = await core.probe();
    const beforeTakes = await takeCount();
    if (core.writeOutput) {
      const history = Array.from(
        { length: 90 },
        (_, index) => `HISTORY-${String(index).padStart(3, "0")}`,
      ).join("\r\n");
      core.writeOutput(`\r\n${history}\r\n`);
    }
    await input.press(open);
    await expect(query).toBeFocused();
    await expect(search.getByRole("status")).toHaveText("搜索当前终端的屏幕与已加载历史");
    await query.fill("keys[");
    await expect(search.getByRole("status")).toHaveText("第 1 项，共 1 项");
    await query.fill("history-00");
    await expect(search.getByRole("status")).toHaveText("第 1 项，共 10 项");
    await query.press("Shift+Enter");
    await expect(search.getByRole("status")).toHaveText("第 10 项，共 10 项");
    await query.press("Enter");
    await expect(search.getByRole("status")).toHaveText("第 1 项，共 10 项");
    if (apple) {
      await query.press("Meta+Shift+g");
      await expect(search.getByRole("status")).toHaveText("第 10 项，共 10 项");
      await query.press("Meta+g");
      await expect(search.getByRole("status")).toHaveText("第 1 项，共 10 项");
    }

    const exact = search.getByRole("button", { name: "区分大小写" });
    await exact.click();
    await expect(exact).toHaveAttribute("aria-pressed", "true");
    await expect(search.getByRole("status")).toHaveText("没有匹配");
    await query.fill("HISTORY-00");
    await expect(search.getByRole("status")).toHaveText("第 1 项，共 10 项");
    await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
    await checkSearchAxe(search);
    await page.screenshot({ path: screenshot("search-web-matches.light.png") });

    if (core.writeOutput) {
      await query.fill("OUTPUT-LATER");
      await expect(search.getByRole("status")).toHaveText("没有匹配");
      core.writeOutput("\r\nOUTPUT-LATER\r\n");
      await expect(search.getByRole("status")).toHaveText("第 1 项，共 1 项");
    }

    await query.press("Escape");
    await expect(search).toHaveCount(0);
    await expect(input).toBeFocused();
    await input.press("x");
    await expect
      .poll(core.probe)
      .toMatchObject({ keys: `${before.keys}78`, grid: before.grid, pid: before.pid });
    expect(await takeCount()).toBe(beforeTakes);
    await test.info().attach("Web 搜索前后的 PTY 与接管探针", {
      body: JSON.stringify({ before, after: await core.probe(), takeRequests: beforeTakes }),
      contentType: "application/json",
    });

    // 夹具注入的历史不进入重连快照。用真实 core 在新视图上重建同一视觉状态。
    if (core.writeOutput) return;
    const view = output.locator("[data-terminal-view]");
    const lightView = await view.elementHandle({ timeout: 5_000 });
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    await expect.poll(() => lightView.evaluate((element) => element.isConnected)).toBe(false);
    await expect(view.locator("canvas")).toBeVisible();
    await page.getByRole("button", { name: "搜索当前终端" }).click();
    await expect(query).toBeEditable();
    await exact.click();
    await query.fill("HISTORY-00");
    await expect(search.getByRole("status")).toHaveText("第 1 项，共 10 项");
    await checkSearchAxe(search);
    await page.screenshot({ path: screenshot("search-web-matches.dark.png") });
  } finally {
    await cleanUp(
      () => local?.dispose(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

test("桌面原生搜索快捷键只打开一次且恢复终端焦点 @desktop", async () => {
  test.skip(
    process.env.SIGO_TEST_DESKTOP !== "1" || !process.env.SIGO_TEST_HC,
    "需要 Electron 图形会话和真实隔离 core",
  );
  test.setTimeout(60_000);
  const root = mkdtempSync("/tmp/sigo-desktop-search-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let app: Awaited<ReturnType<typeof launchDesktop>> | undefined;
  try {
    core = await startCore(join(root, "core"), probeName, undefined, { mode: "search-history" });
    app = await launchDesktop(root, undefined, { env: { HC_SOCKET: core.socketPath } });
    const page = await app.firstWindow();
    await page.getByRole("link", { name: probeName, exact: true }).click();
    const { output, input, search, query } = terminal(page);
    await expect(output.locator("canvas")).toBeVisible();
    await output.focus();
    await nativeKey(app, "Enter");
    await expect(input).toBeFocused();
    const before = await core.probe();
    await nativeKey(app, "F", process.platform === "darwin" ? ["meta"] : ["control", "shift"], 2);
    await expect(search).toHaveCount(1);
    await expect(query).toBeFocused();
    const status = search.getByRole("status");
    await query.fill("0000 needle-page");
    await expect(status).toHaveText("第 1 项，共 1 项");
    await expect(query).toHaveValue("0000 needle-page");
    await page.screenshot({ path: screenshot("search-desktop-matches.png") });
    await query.fill("needle-page");
    await expect(status).toHaveText("第 1 项，共 1004 项，当前页已加载 1000 项。");
    await expect(search.getByRole("button", { name: "下一个匹配" })).toBeEnabled();
    await page.screenshot({ path: join(evidenceDir("SIGO-242"), "search-desktop-large.png") });
    if (process.platform === "darwin") {
      await nativeKey(app, "G", ["meta", "shift"]);
      await expect(status).toHaveText(/^第 1004 项，共 1004 项/);
      await nativeKey(app, "G", ["meta"]);
      await expect(status).toHaveText(/^第 1 项，共 1004 项/);
    }
    await nativeKey(app, "Escape");
    await expect(search).toHaveCount(0);
    await expect(input).toBeFocused();
    await nativeKey(app, "X");
    await expect
      .poll(core.probe)
      .toMatchObject({ keys: `${before.keys}78`, grid: before.grid, pid: before.pid });
    await test.info().attach("原生快捷键前后的 PTY 探针", {
      body: JSON.stringify({ before, after: await core.probe() }, null, 2),
      contentType: "application/json",
    });
  } finally {
    await cleanUp(
      () => app?.close(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

test("浏览器在 1004 个匹配中跨页并首尾循环", async ({ browser, page }) => {
  test.setTimeout(60_000);
  const root = mkdtempSync("/tmp/sigo-terminal-search-pages-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  let competitor: BrowserContext | undefined;
  let competitorPage: Page | undefined;
  let scopeProof: { retired: number; held: number } | undefined;
  let releasePage = () => {};
  const heldPage = new Promise<void>((resolve) => {
    releasePage = resolve;
  });
  try {
    core = await startCore(join(root, "core"), probeName, undefined, { mode: "search-history" });
    if (core.writeOutput) {
      await page.context().route("**/api/terminal/screen/update", async (route) => {
        if (route.request().postData()?.includes('"index":1003')) await heldPage;
        await route.continue();
      });
    }
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: "light" });
    await page.addInitScript({
      path: createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
    });
    const screen = await captureScreen(page);
    await local.signIn(page);
    const api = await installApiProbe(page);
    await page.goto(local.href);
    await page.getByRole("link", { name: probeName, exact: true }).click();
    const { output, input, query, search } = terminal(page);
    await expect(output.locator("canvas")).toBeVisible();
    const lost = page.locator('[data-slot="pane-takeover"]');
    if (!core.writeOutput) {
      await output.press("Enter");
      await input.press("k");
      await expect.poll(core.probe).toMatchObject({ keys: "6b" });
      competitor = await browser.newContext();
      const otherPage = await competitor.newPage();
      competitorPage = otherPage;
      await local.signIn(otherPage);
      const blank = new URL("/search-competitor-fixture", local.origin).href;
      // 只给第二个会话一个同源文档，接管和校验请求都走真实 Companion。
      await otherPage.route(blank, (route) =>
        route.fulfill({ contentType: "text/html", body: "<title>竞争观察者</title>" }),
      );
      await otherPage.goto(blank);
      const { streamId, generation, receipt } =
        await test.step("竞争会话取权并读取回执", async () => {
          const claimed = await takeControlReceiptFromOtherViewer(otherPage, "t7");
          expect(claimed.status).toBe(200);
          return { streamId: claimed.streamId, ...controlReceiptSchema.parse(claimed.receipt) };
        });
      const activity = new URL("/api/terminal/activity", blank).href;
      const options = {
        headers: { Origin: local.origin },
        data: { streamId, generation, receipt },
      };
      scopeProof = await test.step("同一有效回执只被竞争会话接受", async () => {
        const held = await otherPage.request.post(activity, options);
        const retired = await page.request.post(activity, options);
        expect(held.status()).toBe(200);
        expect(retired.status()).toBe(409);
        expect(await retired.json()).toEqual({ error: "control_changed" });
        return { held: held.status(), retired: retired.status() };
      });
      await expect(lost).toBeVisible();
    }
    const before = await core.probe();
    const takes = (await api.requests("/api/terminal/control")).length;
    await page.getByRole("button", { name: "搜索当前终端" }).click({ timeout: 5000 });
    await expect(query).toBeEditable();
    core.writeOutput?.(
      Array.from(
        { length: 1004 },
        (_, index) =>
          `${String(index).padStart(4, "0")} ${index ? "NEEDLE-PAGE" : "needle-page"}\r\n`,
      ).join(""),
    );
    const status = search.getByRole("status");
    await query.fill("needle-page");
    await expect(status).toHaveText(/^第 1 项，.*1004 项/);
    await query.press("Shift+Enter");
    if (core.writeOutput) {
      await expect(status).toHaveText("正在加载第 1004 项…当前第 1 项，共 1004 项。");
      await expect(search.getByRole("button", { name: "下一个匹配" })).toBeDisabled();
      await checkSearchAxe(search);
      await page.screenshot({
        path: join(evidenceDir("SIGO-242"), "search-web-page-loading.light.png"),
      });
      await expect(status).toHaveText("第 1004 项加载失败。当前第 1 项，共 1004 项。", {
        timeout: 8_000,
      });
      await checkSearchAxe(search);
      await page.screenshot({
        path: join(evidenceDir("SIGO-242"), "search-web-page-error.light.png"),
      });
      releasePage();
      await search.getByRole("button", { name: "重试加载匹配" }).click();
      await expect(query).toBeFocused();
    }
    await expect(status).toHaveText(/^第 1004 项，共 1004 项/);
    await expect.poll(screen).toContain("0000 needle-page");
    await query.press("Enter");
    await expect(status).toHaveText(/^第 1 项，共 1004 项/);
    await expect.poll(screen).toContain("1003 NEEDLE-PAGE");
    await checkSearchAxe(search);
    await page.screenshot({ path: join(evidenceDir("SIGO-242"), "search-web-large.light.png") });

    await query.press("Shift+Enter");
    await expect(status).toHaveText(/^第 1004 项，共 1004 项/);
    for (const index of [1003, 1002, 1001, 1000]) {
      await query.press("Shift+Enter");
      await expect(status).toHaveText(new RegExp(`^第 ${index} 项，共 1004 项`));
    }
    await query.press("Enter");
    await expect(status).toHaveText("第 1001 项，共 1004 项，当前页已加载 4 项。");
    await expect.poll(screen).toContain("0003 NEEDLE-PAGE");
    await search.getByRole("button", { name: "区分大小写" }).click();
    await expect(status).toHaveText("第 1 项，共 1 项");
    await expect.poll(screen).toContain("0000 needle-page");
    await query.press("Escape");
    await expect(search).toHaveCount(0);
    expect(await core.probe()).toEqual(before);
    expect(await api.requests("/api/terminal/control")).toHaveLength(takes);
    if (!core.writeOutput) await expect(lost).toBeVisible();
    await test.info().attach("跨页前后的 PTY 与接管探针", {
      body: JSON.stringify({
        before,
        after: await core.probe(),
        takeRequests: takes,
        scopeProof,
      }),
      contentType: "application/json",
    });
  } finally {
    releasePage();
    await cleanUp(
      async () => {
        if (competitorPage?.isClosed() !== false) return;
        await competitorPage.evaluate(() => {
          const stop: unknown = Reflect.get(window, "stopCompetingViewer");
          if (typeof stop === "function") stop();
        });
      },
      () => competitor?.close(),
      () => local?.dispose(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});

test("真实终端的同步改写与持续输出不会把旧页用到新画面", async ({ page }) => {
  test.skip(!process.env.SIGO_TEST_HC, "需要真实隔离 core 的同步输出和历史回收");
  test.setTimeout(30_000);
  const root = mkdtempSync("/tmp/sigo-search-display-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  let releasePage = () => {};
  const hold = new Promise<void>((resolve) => {
    releasePage = resolve;
  });
  let held = false;
  try {
    core = await startCore(join(root, "core"), probeName, undefined, { mode: "search-history" });
    const probe = core.probe;
    await page.context().route("**/api/terminal/screen/update", async (route) => {
      if (route.request().postData()?.includes('"index":1003')) {
        held = true;
        await hold;
      }
      await route.continue();
    });
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    await page.setViewportSize({ width: 1440, height: 900 });
    const screen = await captureScreen(page);
    await local.signIn(page);
    const api = await installApiProbe(page);
    await page.goto(local.href);
    await page.getByRole("link", { name: probeName, exact: true }).click();
    const { output, query, search } = terminal(page);
    await expect(output.locator("canvas")).toBeVisible();
    const before = await probe();
    const takes = await api.requests("/api/terminal/control");
    await page.getByRole("button", { name: "搜索当前终端" }).press("Enter");
    await expect(query).toBeEditable();
    const status = search.getByRole("status");

    await query.fill("needle-page");
    await expect(status).toHaveText(/^第 1 项，共 1004 项/);
    await query.press("Enter");
    await expect(status).toHaveText(/^第 2 项，共 1004 项/);
    const appliedFrames = () =>
      page.evaluate(() => {
        const host = Reflect.get(window, "sigoTerminalHost") as {
          traffic: () => { frames: number };
        };
        return host.traffic().frames;
      });
    const beforeMetadata = await appliedFrames();
    core.update("q");
    await expect.poll(probe).toMatchObject({ keys: `${before.keys}71` });
    await expect.poll(appliedFrames).toBeGreaterThan(beforeMetadata);
    const afterMetadata = await appliedFrames();
    await expect(status).toHaveText(/^第 2 项，共 1004 项/);
    await query.press("Enter");
    await expect(status).toHaveText(/^第 3 项，共 1004 项/);

    core.update("s");
    await expect.poll(probe).toMatchObject({ keys: `${before.keys}7173` });
    await query.fill("SYNC-ONLY");
    await expect(status).toHaveText("正在等待终端画面更新…");
    expect(await screen()).not.toContain("SYNC-ONLY");
    await page.screenshot({ path: join(evidenceDir("SIGO-242"), "search-web-waiting.png") });
    expect(await status.textContent()).toBe("正在等待终端画面更新…");
    core.update("e");
    await expect(status).toHaveText(/第 1 项，共 1 项/);
    await expect.poll(screen).toContain("SYNC-ONLY");

    await query.fill("needle-page");
    await expect(status).toHaveText(/^第 1 项，.*1004 项/);
    await query.press("Shift+Enter");
    await expect.poll(() => held).toBe(true);
    await expect(status).toHaveText("正在加载第 1004 项…当前第 1 项，共 1004 项。");
    core.update("r");
    await expect.poll(probe).toMatchObject({ tick: 16 });
    await expect.poll(screen).toContain("REFRESHED NEEDLE-PAGE");
    releasePage();
    await expect(status).toHaveText(/^终端输出已变化，已从第 1 项重新开始。第 1 项，共 1 项$/);
    await expect.poll(screen).toContain("REFRESHED NEEDLE-PAGE");
    await page.screenshot({ path: join(evidenceDir("SIGO-242"), "search-web-refreshed.png") });
    await query.press("Escape");
    await expect(search).toHaveCount(0);
    const after = await probe();
    expect(after).toMatchObject({
      keys: `${before.keys}71736572`,
      grid: before.grid,
      pid: before.pid,
    });
    expect(await api.requests("/api/terminal/control")).toEqual(takes);
    await test.info().attach("同步输出和回收前后的 PTY 探针", {
      body: JSON.stringify({
        before,
        after,
        beforeMetadata,
        afterMetadata,
        takeRequests: takes.length,
      }),
      contentType: "application/json",
    });
  } finally {
    releasePage();
    await cleanUp(
      () => local?.dispose(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});
