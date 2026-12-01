import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { z } from "zod";

import { cleanUp, layoutRpc, startCore } from "./core-fixture.ts";
import { launchDesktop } from "./desktop-fixture.ts";
import { fourPaneRegions, fourPaneSpace } from "./four-pane-scene.ts";
import { captureWorkbench, classifyWorkbench } from "./space-switch-frames.ts";
import { referenceFrame, summarize } from "./space-switch-timing.ts";

const stampSchema = z.object({
  phase: z.string(),
  at: z.number(),
  tabId: z.string().optional(),
  duration: z.number().optional(),
});
const fixtures = [
  ["AAAA", 4],
  ["BBBB", 4],
  ["CCCC", 1],
  ["DDDD", 3],
  ["EEEE", 4],
  ["FFFF", 1],
] as const;

function watchTabs() {
  const stamps: unknown[] = [];
  Reflect.set(window, "prewarmStamps", stamps);
  document.addEventListener(
    "click",
    (event) => {
      if (event.isTrusted && event.target instanceof Element && event.target.closest("[role=tab]"))
        stamps.push({ phase: "click", at: performance.timeOrigin + performance.now() });
    },
    true,
  );
  document.addEventListener("sigo:test:scene-timing", (event) => {
    if (event instanceof CustomEvent) stamps.push(event.detail);
  });
}

const stampsOf = async (page: Page) =>
  z.array(stampSchema).parse(await page.evaluate(() => Reflect.get(window, "prewarmStamps")));

async function clickTab(page: Page, name: string, pointer = false) {
  const before = (await stampsOf(page)).length;
  const tab = page.getByRole("tab", {
    name: name === "BBBB" ? "BBBB-wide-tab" : name + "-tab",
    exact: true,
  });
  if (pointer) await tab.click({ timeout: 5_000 });
  else await tab.press("Enter");
  await expect(tab)
    .toHaveAttribute("aria-selected", "true", { timeout: 15_000 })
    .catch(async (error: unknown) => {
      console.info(
        name,
        (await stampsOf(page)).slice(before),
        await page.getByRole("alert").allTextContents(),
      );
      throw error;
    });
  await expect
    .poll(async () =>
      (await stampsOf(page))
        .slice(before)
        .some((s) => s.phase === "interactive" && s.tabId === name + "-tab"),
    )
    .toBe(true);
  const trace = (await stampsOf(page)).slice(before);
  const phase = (id: string) => {
    const event = trace.find(
      (s) => s.phase === id && (id === "click" || s.tabId === name + "-tab"),
    );
    if (!event) throw new Error(`缺少 ${name} 的 ${id} 时间`);
    return event;
  };
  const click = phase("click").at;
  expect(trace.filter((s) => s.phase === "published")).toHaveLength(1);
  return {
    name,
    click,
    published: phase("published").at - click,
    live: phase("live").at - click,
    interactive: phase("interactive").at - click,
    trace,
  };
}

test("本机预热保留混合布局标签，校尺后首次发布完整画面 @desktop", async () => {
  const testInfo = test.info();
  test.skip(
    !process.env.SIGO_TEST_HC || process.env.SIGO_TEST_DESKTOP !== "1",
    "需要真实隔离 core 和 Electron",
  );
  test.setTimeout(100_000);
  const root = mkdtempSync("/tmp/sigo-prewarm-");
  const socket = join(root, "herdr-core", "default.sock");
  mkdirSync(join(root, "herdr-core"));
  mkdirSync(testInfo.outputDir, { recursive: true });
  let core: Awaited<ReturnType<typeof startCore>> | undefined;
  let app: ElectronApplication | undefined;
  try {
    const names = fixtures.flatMap(([name, count]) =>
      Array.from({ length: count }, (_, index) => `${name.toLowerCase()}-${index + 1}`),
    );
    const isolated = await startCore(join(root, "core"), names[0]!, socket, {
      extraTerminals: names.slice(1),
      sceneMarkers: true,
    });
    core = isolated;
    const addresses = ["t7", ...isolated.extraAddresses];
    let start = 0;
    const tabs = fixtures.map(([name, count]) => {
      const slice = addresses.slice(start, start + count);
      start += count;
      const tab = fourPaneSpace(name, slice).tabs[0]!;
      const root =
        count === 1
          ? { type: "block", id: name + "-pane0", content: { terminal: slice[0] } }
          : tab.root;
      return { ...tab, root };
    });
    const { result } = z
      .object({ result: z.object({ version: z.number() }) })
      .parse(await layoutRpc(socket, "doc.get"));
    await layoutRpc(socket, "doc.set", {
      version: result.version,
      value: {
        spaces: [{ id: "AAAA", name: "同一 Space", folder: "", tabs }],
      },
    });
    const probes = () =>
      Promise.all([isolated.probe(), ...addresses.slice(1).map((_, i) => isolated.probeExtra!(i))]);
    await expect(async () => {
      expect(await probes()).toHaveLength(names.length);
    }).toPass({ timeout: 10_000 });
    const before = await probes();
    app = await launchDesktop(root, undefined, { env: { HC_SOCKET: socket } });
    const page = await app.firstWindow();
    await page.addInitScript(watchTabs);
    await page.reload();
    expect(await page.evaluate(() => localStorage.getItem("sigo:debug:tab-retention"))).toBeNull();
    try {
      await expect
        .poll(
          async () =>
            (await stampsOf(page)).filter((s) => s.phase === "prewarm-needs-resize").length,
          {
            timeout: 20_000,
          },
        )
        .toBe(5);
    } catch (error) {
      const debug = await page.locator(".workspace-tree").evaluateAll((panels) =>
        panels.map((panel) => ({
          attributes: [...panel.attributes].map(({ name, value }) => [name, value]),
          viewports: panel.querySelectorAll(".terminal-viewport").length,
          errored: [...panel.querySelectorAll("[role=alert]")].map((e) => e.textContent),
        })),
      );
      console.info("预热状态", debug, await stampsOf(page));
      throw error;
    }
    await expect(page.locator(".workspace-tree[data-scene-prewarm]")).toHaveCount(0);
    await expect(page.locator(".workspace-tree[hidden]")).toHaveCount(5);
    await expect(page.locator(".workspace-tree[hidden] .terminal-viewport canvas")).toHaveCount(0);
    const warmed = await stampsOf(page);
    await page.getByRole("tab").evaluateAll((tabs) => {
      for (const index of [1, 2, 0]) {
        const button = tabs[index];
        if (button instanceof HTMLButtonElement) button.click();
      }
    });
    await expect(page.getByRole("tab", { name: "AAAA-tab", exact: true })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(page.locator(".workbench-scene-canvas")).toHaveCount(0);
    expect(
      (await stampsOf(page)).slice(warmed.length).filter((stamp) => stamp.phase === "published"),
    ).toEqual([]);

    expect((await probes()).slice(4).map(({ grid, keys }) => ({ grid, keys }))).toEqual(
      before.slice(4).map(({ grid, keys }) => ({ grid, keys })),
    );

    const regions = Object.fromEntries(
      Object.entries(await fourPaneRegions(page, "tab")).filter(([name]) =>
        name.startsWith("终端色标"),
      ),
    );
    const sourceFrame = await referenceFrame(page);
    const stopCapture = await captureWorkbench(page);
    // 校尺后的首组画面已发布时更改焦点，交接仍须完成并恢复输入。
    await page.evaluate(() => {
      const published = (event: Event) => {
        if (!(event instanceof CustomEvent) || event.detail?.phase !== "published") return;
        document.removeEventListener("sigo:test:scene-timing", published);
        requestAnimationFrame(() => {
          const pane = document.querySelectorAll(
            '.workspace-tree:not([hidden]) [data-slot="pane-card"]',
          )[1];
          pane?.dispatchEvent(
            new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse", button: 0 }),
          );
        });
      };
      document.addEventListener("sigo:test:scene-timing", published);
    });
    const first = [];
    let firstFrames: { png: Buffer; time: number }[] = [];
    let firstTargetFrame: Buffer | undefined;
    for (const [name, count] of fixtures.slice(1)) {
      first.push(await clickTab(page, name, name === "BBBB"));
      if (name === "BBBB") {
        await expect(
          page.locator('.workspace-tree:not([hidden]) [data-slot="pane-card"]').nth(1),
        ).toHaveAttribute("data-focused", "true");
        firstFrames = await stopCapture();
        firstTargetFrame = await referenceFrame(page);
      }
      const panel = page.locator(`.workspace-tree[data-scene-tab="${name}-tab"]:not([hidden])`);
      await expect(panel.locator(".terminal-viewport canvas")).toHaveCount(count);
    }
    const firstClick = first[0]!;
    const classify = classifyWorkbench(sourceFrame, firstTargetFrame!, regions, []);
    const frames = firstFrames
      .filter(({ time }) => time * 1_000 >= firstClick.click)
      .map(({ png, time }) => ({
        at: time * 1_000 - firstClick.click,
        panes: Object.values(classify(png)),
      }));
    writeFileSync(
      testInfo.outputPath("四窗格合成帧.json"),
      JSON.stringify({ firstClick, regions, frames }, null, 2),
    );
    const firstComplete = frames.findIndex(({ panes }) => panes.every((pane) => pane === "目标"));
    expect(firstComplete).toBeGreaterThanOrEqual(0);
    for (const { panes } of frames.slice(0, firstComplete))
      expect(panes).toEqual(Array.from({ length: 4 }, () => "旧"));
    for (const { panes } of frames.slice(firstComplete))
      expect(panes).toEqual(Array.from({ length: 4 }, () => "目标"));
    const sizesAfterVisits = await probes();
    expect(
      sizesAfterVisits.slice(4).every(({ grid }, i) => grid.join() !== before[i + 4]?.grid.join()),
    ).toBe(true);
    await expect
      .poll(() =>
        page.evaluate(() =>
          document.activeElement?.closest(".workspace-tree")?.getAttribute("data-scene-tab"),
        ),
      )
      .toBe("FFFF-tab");
    await page.keyboard.type("z");
    await expect
      .poll(async () => (await probes()).map(({ keys }) => keys))
      .toEqual(names.map((_, i) => (i === names.length - 1 ? "7a" : "")));

    // 窗口尺寸变化清理旧几何。再次打开应走实时准备并恢复可输入。
    const width = await page.evaluate(() => innerWidth);
    await app.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0]!;
      const [width, height] = window.getContentSize();
      window.setContentSize(width! - 24, height!);
    });
    await expect.poll(() => page.evaluate(() => innerWidth)).not.toBe(width);
    const recovered = await clickTab(page, "BBBB");

    // 真正超出后台窗格上限：复用同一批探针的地址，仅扩展后台布局。
    const extra = Array.from({ length: 25 }, (_, index) => {
      const name = `余${index}`;
      return {
        id: name + "-tab",
        name: name + "-tab",
        root: { id: name + "-pane", type: "block", content: { terminal: addresses[0] } },
      };
    });
    const { result: latest } = z
      .object({ result: z.object({ version: z.number() }) })
      .parse(await layoutRpc(socket, "doc.get"));
    await layoutRpc(socket, "doc.set", {
      version: latest.version,
      value: {
        spaces: [{ id: "AAAA", name: "同一 Space", folder: "", tabs: [...tabs, ...extra] }],
      },
    });
    await expect(page.getByRole("tab", { name: "余24-tab", exact: true })).toBeAttached();
    await expect(page.locator("[data-warming]")).toHaveCount(0, { timeout: 20_000 });
    await expect(page.locator('.workspace-tree[data-scene-tab="余0-tab"][hidden]')).toHaveCount(1);
    await expect(page.locator('.workspace-tree[data-scene-tab="余24-tab"]')).toHaveCount(0);
    const budgetRecovery = await clickTab(page, "余24");

    // 保留默认开关，冻结空闲任务以复现启动后尚未来得及准备的点击。
    await page.addInitScript(() => {
      window.requestIdleCallback = () => 0;
    });
    await page.reload();
    await expect(
      page.locator('.workspace-tree[data-scene-tab="余24-tab"]:not([hidden])'),
    ).toHaveCount(1);
    await expect(page.locator("[data-scene-handoff], [data-scene-sizing]")).toHaveCount(0);
    const startupRecovery = await clickTab(page, "BBBB");
    const published = summarize(first.map((sample) => sample.published));
    writeFileSync(
      testInfo.outputPath("首次发布与冷恢复.json"),
      JSON.stringify(
        {
          published,
          first,
          warmed,
          recovered,
          budgetRecovery,
          startupRecovery,
          before,
          sizesAfterVisits,
        },
        null,
        2,
      ),
    );
    console.info("首次发布", published, "四窗格首组窗口采样", frames[firstComplete]?.at, "冷恢复", {
      resize: recovered.published,
      budget: budgetRecovery.published,
      startup: startupRecovery.published,
    });
  } finally {
    await cleanUp(
      () => app?.close(),
      () => core?.stop(),
      () => rmSync(root, { recursive: true, force: true }),
    );
  }
});
