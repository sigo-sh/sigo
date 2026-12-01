import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type ElectronApplication } from "@playwright/test";
import { z } from "zod";

import { cleanUp, layoutRpc, startCore } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";
import { fourPaneSpace } from "./four-pane-scene.ts";
import { watchSwitch, type Stamp } from "./space-switch-timing.ts";

test("已准备的 Space 首次切入完成校尺，从不同来源返回时复用画面 @desktop", async () => {
  test.skip(
    !process.env.SIGO_TEST_HC || process.env.SIGO_TEST_DESKTOP !== "1",
    "需要真实隔离 core 和 Electron",
  );
  test.setTimeout(90_000);
  const info = test.info();
  const root = mkdtempSync("/tmp/sigo-space-prewarm-");
  const socket = join(root, "herdr-core", "default.sock");
  mkdirSync(join(root, "herdr-core"));
  mkdirSync(info.outputDir, { recursive: true });
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let app: ElectronApplication | undefined;
  try {
    const ids = ["AAAA", "BBBB", "CCCC"];
    const names = ids.flatMap((id) => [1, 2, 3, 4].map((i) => id.toLowerCase() + "-" + i));
    const isolated = await startCore(join(root, "core"), names[0]!, socket, {
      extraTerminals: names.slice(1),
      sceneMarkers: true,
    });
    core = isolated;
    const addresses = ["t7", ...isolated.extraAddresses];
    const spaces = ids.map((id, i) => fourPaneSpace(id, addresses.slice(i * 4, i * 4 + 4)));
    const response: unknown = await layoutRpc(socket, "doc.get");
    const { result } = z.object({ result: z.object({ version: z.number() }) }).parse(response);
    await layoutRpc(socket, "doc.set", { version: result.version, value: { spaces } });
    const probes = () =>
      Promise.all([
        isolated.probe(),
        ...isolated.extraAddresses.map((_, index) => isolated.probeExtra!(index)),
      ]);
    await expect(async () => expect(await probes()).toHaveLength(names.length)).toPass();
    const before = await probes();

    app = await launchDesktop(root, undefined, { env: { HC_SOCKET: socket } });
    const page = await app.firstWindow();
    await page.addInitScript(watchSwitch);
    await page.reload();
    await expect(page.locator(".workspace-tree[hidden]")).toHaveCount(2);
    await expect(page.locator("[data-warming], [data-scene-prewarm]")).toHaveCount(0, {
      timeout: 20_000,
    });
    await expect(page.locator(".workspace-tree[hidden][data-scene-ready]")).toHaveCount(0);
    expect((await probes()).slice(4).map(({ grid, keys }) => [grid, keys])).toEqual(
      before.slice(4).map(({ grid, keys }) => [grid, keys]),
    );

    const traces = [];
    for (const [id, cached] of [
      ["BBBB", false],
      ["AAAA", true],
      ["CCCC", false],
      ["BBBB", true],
    ] as const) {
      await page.evaluate(() => {
        (Reflect.get(window, "switchStamps") as Stamp[]).length = 0;
      });
      const row = page.locator(`[data-slot=space-row][data-space-id="${id}"]`);
      await row.click();
      await expect(row).toHaveAttribute("aria-pressed", "true");
      await page.waitForFunction(
        (target) =>
          (Reflect.get(window, "switchStamps") as Stamp[]).some(
            (stamp) => stamp.phase === "interactive" && stamp.target === target,
          ),
        id,
        { timeout: 15_000 },
      );
      const stamps = await page.evaluate(() => Reflect.get(window, "switchStamps") as Stamp[]);
      const click = stamps.find((stamp) => stamp.phase === "click");
      const published = stamps.find((stamp) => stamp.phase === "published");
      const interactive = stamps.find((stamp) => stamp.phase === "interactive");
      if (!click?.trusted || !published || !interactive) throw new Error("缺少真实点击或交接时间");
      expect(published).toMatchObject({ target: id, cached });
      if (cached && (!process.env.CI || process.env.SIGO_TEST_PERF === "1")) {
        expect(published.at - click.at).toBeLessThanOrEqual(50);
      }
      await expect(
        page.locator(".workspace-tree:not([hidden]) .terminal-viewport canvas"),
      ).toHaveCount(4);
      traces.push({
        id,
        published: published.at - click.at,
        interactive: interactive.at - click.at,
        stamps,
      });
    }
    await page.keyboard.type("z");
    await expect
      .poll(async () => (await probes()).map(({ keys }) => keys))
      .toEqual(names.map((_, i) => (i === 4 ? "7a" : "")));
    writeFileSync(info.outputPath("跨 Space.json"), JSON.stringify(traces, null, 2));
    console.info(
      "跨 Space 点击耗时",
      traces.map(({ id, published, interactive }) => ({ id, published, interactive })),
    );
  } finally {
    await cleanUp(
      () => app?.close(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});
