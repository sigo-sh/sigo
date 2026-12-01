import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { installApiProbe } from "./api-probe.ts";
import { cleanUp, evidenceDir, startCore } from "./core-fixture.ts";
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
    core = await startCore(join(root, "core"), probeName, undefined, { sceneMarkers: "one-shot" });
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
      await query.fill("TRUNCATED-LITERAL");
      core.writeOutput("TRUNCATED-LITERAL\r\n".repeat(1004));
      await expect(search.getByRole("status")).toHaveText(
        "第 1 项，可遍历 1000 项，共 1004 项，结果已截断。",
      );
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
    core = await startCore(join(root, "core"), probeName, undefined, { sceneMarkers: "one-shot" });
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
    await query.fill("HISTORY-00");
    await expect(search.getByRole("status")).toHaveText("第 1 项，共 10 项");
    if (process.platform === "darwin") {
      await nativeKey(app, "G", ["meta", "shift"]);
      await expect(search.getByRole("status")).toHaveText("第 10 项，共 10 项");
    }
    await page.screenshot({ path: screenshot("search-desktop-matches.png") });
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
