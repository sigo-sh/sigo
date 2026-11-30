import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type ElectronApplication } from "@playwright/test";
import { z } from "zod";

import { cleanUp, layoutRpc, startCore } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";
import { fourPaneSpace } from "./four-pane-scene.ts";

const stampSchema = z.object({
  phase: z.string(),
  at: z.number(),
  cached: z.boolean().optional(),
  tabId: z.string().optional(),
});

test("已预热的三个标签改变切换顺序仍直接复用完整表面 @desktop", async () => {
  const testInfo = test.info();
  test.skip(
    !process.env.SIGO_TEST_HC || process.env.SIGO_TEST_DESKTOP !== "1",
    "需要桌面和真实隔离 core",
  );
  test.setTimeout(90_000);
  const root = mkdtempSync("/tmp/sigo-response-");
  const output = testInfo.outputPath("response.json");
  mkdirSync(testInfo.outputDir, { recursive: true });
  mkdirSync(join(root, "herdr-core"));
  const socket = join(root, "herdr-core", "default.sock");
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let app: ElectronApplication | undefined;
  try {
    const names = ["aaaa", "bbbb", "cccc"].flatMap((name) =>
      [1, 2, 3, 4].map((index) => `${name}-${index}`),
    );
    core = await startCore(join(root, "core"), names[0]!, socket, {
      extraTerminals: names.slice(1),
      sceneMarkers: true,
    });
    const addresses = ["t7", ...core.extraAddresses];
    const spaces = ["AAAA", "BBBB", "CCCC"].map((name, index) =>
      fourPaneSpace(name, addresses.slice(index * 4, index * 4 + 4)),
    );
    const first = spaces[0]!;
    first.tabs.push(...spaces.slice(1).flatMap((space) => space.tabs));
    const response: unknown = await layoutRpc(socket, "doc.get");
    const { result } = z.object({ result: z.object({ version: z.number() }) }).parse(response);
    await layoutRpc(socket, "doc.set", { version: result.version, value: { spaces: [first] } });
    app = await launchDesktop(root, undefined, { env: { HC_SOCKET: socket } });
    const page = await app.firstWindow();
    await page.addInitScript(() => {
      const stamps: unknown[] = [];
      Reflect.set(window, "responseStamps", stamps);
      document.addEventListener(
        "click",
        (event) => {
          if (event.target instanceof Element && event.target.closest('[role="tab"]'))
            stamps.push({ phase: "click", at: performance.timeOrigin + performance.now() });
        },
        true,
      );
      document.addEventListener("sigo:test:scene-timing", (event) => {
        if (event instanceof CustomEvent) stamps.push(event.detail);
      });
    });
    await page.reload();
    await expect(page.getByRole("tab", { name: "AAAA-tab", exact: true })).toBeVisible();
    await expect(page.locator(".workspace-tree:not([hidden]) canvas")).toHaveCount(4);
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => localStorage.getItem("sigo:debug:space-switch"))).toBeNull();
    const records: { target: string; cached: boolean; published: number; interactive: number }[] =
      [];
    const traces: unknown[] = [];
    // 只清空同一数组，保留已预热的工作台与真实订阅。
    for (const [index, name] of [
      "BBBB",
      "CCCC",
      "AAAA",
      "CCCC",
      "BBBB",
      "AAAA",
      "BBBB",
      "CCCC",
      "AAAA",
    ].entries()) {
      await page.evaluate(() => {
        const stamps: unknown = Reflect.get(window, "responseStamps");
        if (Array.isArray(stamps)) stamps.length = 0;
      });
      const label = name === "BBBB" ? "BBBB-wide-tab" : `${name}-tab`;
      const tab = page.getByRole("tab", { name: label, exact: true });
      await tab.click();
      await expect(tab).toHaveAttribute("aria-selected", "true");
      await expect(page.locator(".workbench-scene-canvas")).toHaveCount(0);
      const raw: unknown = await page.evaluate(() => Reflect.get(window, "responseStamps"));
      const stamps = z.array(stampSchema).parse(raw);
      traces.push({ name, stamps });
      const click = stamps.find((stamp) => stamp.phase === "click");
      const published = stamps.find((stamp) => stamp.phase === "published");
      const interactive = stamps.find((stamp) => stamp.phase === "interactive");
      if (!click || !published || !interactive) throw new Error("缺少真实点击或交接阶段记录");
      if (index >= 3)
        records.push({
          target: name,
          cached: published.cached === true,
          published: published.at - click.at,
          interactive: interactive.at - click.at,
        });
    }
    writeFileSync(output, JSON.stringify({ records, traces }, null, 2));
    console.info("改变切换顺序后的热缓存与响应", records);
    expect(records.map((record) => record.cached)).toEqual(Array(6).fill(true));
  } finally {
    await cleanUp(
      () => app?.close(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});
