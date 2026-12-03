import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import { captureScreen, cleanUp, evidenceDir, startCore } from "./core-fixture.ts";
import { startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";

// SIGO-301（ADR-0028「本地历史」）：herdr-core 只保留约 2630 行，挂载时本地已重放更多，没有更早的输出可补拉。
// 滚到本地历史顶端只显示诚实的边界提示。真实隔离 core：刷屏终端先写 12000 行带序号的历史。

const hc = process.env.SIGO_TEST_HC;
const FLOOD = "long-history";

test("本地 VT 滚到历史顶端显示边界提示，离开顶端收起，不发补拉请求", async ({ page }) => {
  test.skip(!hc, "需要 SIGO_TEST_HC：历史顶端要真实 core 的历史");
  test.setTimeout(120_000);
  const root = mkdtempSync("/tmp/sigo-boundary-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  try {
    core = await startCore(join(root, "core"), "boundary-probe", undefined, {
      floods: [{ name: FLOOD, history: 12_000, rate: 1600 }],
    });
    const fixture = core;
    await expect
      .poll(() => fixture.floodBytes(FLOOD), { timeout: 30_000 })
      .toBeGreaterThan(12_000 * 80);
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: "light" });
    await page.addInitScript({
      path: createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
    });
    const screen = await captureScreen(page);
    await local.signIn(page);
    const requests: string[] = [];
    page.on("request", (request) => requests.push(new URL(request.url()).pathname));
    await page.goto(local.href);
    await page.getByRole("link", { name: FLOOD, exact: true }).click();
    const output = page.getByRole("region", { name: "终端画面" });
    await expect(output.locator("canvas")).toBeVisible();
    await expect.poll(screen, { timeout: 15_000 }).toMatch(/flood \d{8}/);
    const boundary = page.getByRole("status").filter({ hasText: "已是 core 保留的最早输出" });
    await expect(boundary).toHaveCount(0);

    await output.hover();
    await expect
      .poll(async () => {
        await page.mouse.wheel(0, -200_000);
        return output.evaluate((element) => element.scrollTop);
      })
      .toBeLessThan(1);
    await page.mouse.wheel(0, -400);
    await expect(boundary).toBeVisible();
    await page.screenshot({ path: join(evidenceDir("SIGO-301"), "boundary.light.png") });
    const violations = await boundary.evaluate(async (element) => {
      const { axe } = window as typeof window & {
        axe: { run(context: Element, options: unknown): Promise<{ violations: unknown[] }> };
      };
      return (await axe.run(element, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa"] } }))
        .violations;
    });
    expect(violations).toEqual([]);

    await output.hover();
    await page.mouse.wheel(0, 3000);
    await expect(boundary).toHaveCount(0);
    expect(requests.filter((path) => path.includes("history"))).toEqual([]);
  } finally {
    await cleanUp(
      () => local?.dispose(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});
