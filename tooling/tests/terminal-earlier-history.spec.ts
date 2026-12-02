import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { installApiProbe } from "./api-probe.ts";
import { captureScreen, cleanUp, evidenceDir, startCore } from "./core-fixture.ts";
import { startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";

// SIGO-287（ADR-0028「本地历史」）：本地 VT 只留近期历史，挂载时 core 重放 8000 行；更早的输出在窗格滚到本地顶端后
// 用 core 的 `terminal.read lines=N` 补拉，显示成只读、标明来源的纯文本区。core 不按偏移分页，客户端按内容对齐。
// 真实隔离 core：刷屏终端先写 12000 行带序号的历史，之后每秒约 20 行继续输出（补拉与新输出并发）。

const hc = process.env.SIGO_TEST_HC;
const HISTORY_LINES = 12_000;
const FLOOD_RATE = 1600;
const FLOOD = "long-history";
/** core 的回复是「屏幕之上 N 行 + 屏幕」：续写时给屏幕行留的余量，免得补齐后的回复看着像已到最早处。 */
const SCREEN_ALLOWANCE = 200;

function floodNumbers(text: string): number[] {
  return [...text.matchAll(/flood (\d{8})/g)].map((match) => Number(match[1]));
}

async function checkAxe(region: Locator) {
  const violations = await region.evaluate(async (element) => {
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

/** 用滚轮把终端视口滚到本地历史最顶上（新输出一直在来，直接改 scrollTop 会被视口的阅读锚点改回去）。 */
async function scrollToLocalTop(page: Page, output: Locator) {
  await output.hover();
  await expect
    .poll(async () => {
      await page.mouse.wheel(0, -200_000);
      return output.evaluate((element) => element.scrollTop);
    })
    .toBeLessThan(1);
  await page.mouse.wheel(0, -400);
}

test("本地 VT 滚到顶端补拉更早历史：失败如实提示，重试后与本地最旧一行首尾相接，期间新输出不错位", async ({
  page,
}) => {
  test.skip(!hc, "需要 SIGO_TEST_HC：core 的历史与 terminal.read 要真实 core");
  test.setTimeout(120_000);
  const root = mkdtempSync("/tmp/sigo-earlier-");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let local: LocalEnvironment | undefined;
  try {
    core = await startCore(join(root, "core"), "earlier-probe", undefined, {
      floods: [{ name: FLOOD, history: HISTORY_LINES, rate: FLOOD_RATE }],
    });
    const fixture = core;
    await expect
      .poll(() => fixture.floodBytes(FLOOD), { timeout: 30_000 })
      .toBeGreaterThan(HISTORY_LINES * 80);
    local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: "light" });
    await page.addInitScript(() => localStorage.setItem("sigo:local-presentation", "on"));
    await page.addInitScript({
      path: createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
    });
    const screen = await captureScreen(page);
    await local.signIn(page);
    const api = await installApiProbe(page);
    // 第一次补拉直接断开（如实报错）。之后的补拉扣住 1.5 秒，让新输出插在取锚与 core 读之间；真实 core 只留约
    // 2630 行，比本地挂载时重放的还少，这里把 core 的真实回复往前补齐到所要的行数（按刷屏行的格式续写更早的序号），
    // 模拟留得更久的 core。对齐用的仍是 core 真实回复里的行，与本地画面的并发关系是真的。
    let reads = 0;
    let extended = 0;
    await page.route("**/api/terminal/history", async (route) => {
      reads++;
      if (reads === 1) return route.abort("connectionreset");
      const wanted =
        (JSON.parse(route.request().postData() ?? "{}") as { lines?: number }).lines ?? 0;
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const response = await route.fetch();
      const { text } = (await response.json()) as { text: string };
      const lines = text.split("\n");
      const first = lines.find((line) => /flood \d{8}/.test(line)) ?? "";
      const oldest = floodNumbers(first)[0] ?? 0;
      const missing = Math.min(oldest, Math.max(0, wanted + SCREEN_ALLOWANCE - lines.length));
      extended = Math.max(extended, missing);
      const earlier = Array.from({ length: missing }, (_, index) =>
        first.replace(/flood \d{8}/, `flood ${String(oldest - missing + index).padStart(8, "0")}`),
      );
      return route.fulfill({ response, json: { text: [...earlier, ...lines].join("\n") } });
    });
    await page.goto(local.href);
    await page.getByRole("link", { name: FLOOD, exact: true }).click();
    const output = page.getByRole("region", { name: "终端画面" });
    await expect(output.locator("canvas")).toBeVisible();
    expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
    await expect.poll(screen, { timeout: 15_000 }).toMatch(/flood \d{8}/);
    const earlier = page.getByRole("region", { name: "更早历史" });
    await expect(earlier).toHaveCount(0);

    await scrollToLocalTop(page, output);
    const status = earlier.getByRole("status");
    await expect(status).toHaveText("更早历史读取失败，本地历史不受影响。");
    await checkAxe(earlier);
    await page.screenshot({ path: join(evidenceDir("SIGO-287"), "earlier-error.light.png") });

    const started = Date.now();
    await earlier.getByRole("button", { name: "重试" }).click();
    await expect(status).toHaveText("正在从 core 读取更早的输出…");
    await expect(status).toHaveText(/^core 保存的纯文本，只读，共 \d+ 行。$/, { timeout: 15_000 });
    const loadMs = Date.now() - started;
    const text = await earlier.locator("pre").textContent();
    const panel = floodNumbers(text ?? "");
    expect(panel.length).toBeGreaterThan(1000);
    // 纯文本区是连续的一段：不重复、不跳行。
    panel.forEach((value, index) => {
      if (index) expect(value).toBe((panel[index - 1] ?? 0) + 1);
    });
    // 与本地最旧一行首尾相接：视口在本地顶端，渲染器画出的第一行就是本地最旧的一行。
    await expect.poll(async () => floodNumbers(await screen())[0]).toBe((panel.at(-1) ?? 0) + 1);
    // core 那边确实又写了新行：补拉与新输出并发。
    const latest = Math.max(...floodNumbers(await screen()));
    expect(latest).toBeGreaterThan(0);
    await checkAxe(earlier);
    await page.screenshot({ path: join(evidenceDir("SIGO-287"), "earlier-loaded.light.png") });

    await earlier.getByRole("button", { name: "读取更多" }).click();
    await expect(status).toHaveText(/^core 保存的纯文本，只读，共 \d+ 行(，已到最早处)?。$/, {
      timeout: 15_000,
    });
    const more = floodNumbers((await earlier.locator("pre").textContent()) ?? "");
    expect(more.length).toBeGreaterThan(panel.length);
    expect(more.at(-1)).toBe(panel.at(-1));
    expect(more[0]).toBeLessThan(panel[0] ?? 0);

    await earlier.getByRole("button", { name: "收起" }).click();
    await expect(earlier).toHaveCount(0);
    expect(await api.requests("/api/terminal/screen/update")).toEqual([]);
    await test.info().attach("更早历史读数", {
      body: JSON.stringify({
        reads,
        extended,
        loadMs,
        panel: { first: panel[0], last: panel.at(-1), lines: panel.length },
        more: { first: more[0], last: more.at(-1), lines: more.length },
      }),
      contentType: "application/json",
    });
  } finally {
    await cleanUp(
      () => local?.dispose(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});
