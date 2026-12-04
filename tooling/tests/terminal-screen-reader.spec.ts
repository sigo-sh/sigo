import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";
import { z } from "zod";

import { captureScreen, startCore } from "./core-fixture.ts";
import { startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";
import { calibratedExitKey } from "./terminal-keyboard-fixture.ts";

// 终端读屏（SIGO-188）：画面在 canvas 里，读屏靠视图里视觉隐藏的「终端输出」列表与 aria-live 播报区。
// 打本机工作台（隔离 core + 探针），验：可见行进可访问树、新输出进播报区、键盘导航（Enter 进输入、
// Shift+Esc 回输出）不变、终端区域 axe 零违规。VoiceOver 实听无法自动化，手测步骤见票证据。

test.setTimeout(120_000);
// 本机页的 CSP 不放行内联脚本；axe 只在测试里注入。
test.use({ bypassCSP: true });

const axeSource = readFileSync(
  createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
  "utf8",
);
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const axeViolationsSchema = z.array(
  z.object({ id: z.string(), help: z.string(), nodes: z.array(z.object({ html: z.string() })) }),
);

/** 只对终端区域跑 axe（页面其余部分由 Gallery 守）。 */
async function terminalViolations(page: Page) {
  await page.addScriptTag({ content: axeSource });
  const violations = await page.evaluate(async (tags) => {
    const { axe } = window as unknown as {
      axe: { run: (context: unknown, options: unknown) => Promise<{ violations: unknown[] }> };
    };
    const result = await axe.run(
      { include: [".terminal-viewport"] },
      { runOnly: { type: "tag", values: tags } },
    );
    return result.violations;
  }, AXE_TAGS);
  return axeViolationsSchema
    .parse(violations)
    .map(({ id, help, nodes }) => `${id}: ${help} — ${nodes.map((node) => node.html).join(" | ")}`);
}

test("终端读屏：可见行进可访问树，新输出进播报区，键盘导航不变，axe 零违规", async ({ page }) => {
  const root = mkdtempSync("/tmp/hb-sr-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  try {
    core = await startCore(join(root, "core"), "reader-probe");
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    const screen = await captureScreen(page);
    await local.signIn(page);
    await page.goto(local.href);
    await page.getByRole("link", { name: "reader-probe" }).click();
    await expect.poll(screen).toContain("KEYS[]");

    const output = page.getByRole("region", { name: "Terminal screen" });
    const lines = output.getByRole("list", { name: "Terminal output" });
    await expect(lines.getByRole("listitem").filter({ hasText: "KEYS[]" })).toHaveCount(1);
    expect(await terminalViolations(page)).toEqual([]);

    // 键盘导航：视口 Enter 进输入；打的字经探针回显成新输出，进播报区。
    await output.focus();
    await output.press("Enter");
    await expect(output).not.toBeFocused();
    await page.keyboard.type("a");
    await expect.poll(screen).toContain("KEYS[61]");
    await expect(lines.getByRole("listitem").filter({ hasText: "KEYS[61]" })).toHaveCount(1);
    await expect(output.locator('[aria-live="polite"]')).toContainText("KEYS[61]");
    const probe = core.probe;
    const beforeExit = await probe();

    // 使用当地校准过的组合回到输出导航；读屏层不加 Tab 停靠点。
    await page.keyboard.press(calibratedExitKey);
    await expect(output).toBeFocused();
    await expect(lines.locator("[tabindex]")).toHaveCount(0);
    expect(await terminalViolations(page)).toEqual([]);

    // 返回同一终端再输入，探针必须只多收到一个普通字符。
    await output.press("Enter");
    await page.keyboard.type("b");
    await expect.poll(async () => (await probe()).keys).toBe("6162");
    const afterReturn = await probe();
    expect(afterReturn.pid).toBe(beforeExit.pid);
    await test.info().attach("退出前与返回后的探针读数", {
      body: JSON.stringify({ beforeExit, afterReturn }, null, 2),
      contentType: "application/json",
    });
  } finally {
    await local?.dispose();
    try {
      await core?.stop();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});
