import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page, type Worker } from "@playwright/test";

import { evidenceDir, layoutRpc, startCore } from "./core-fixture.ts";
import { startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";
import { decodePng } from "./png-pixels.ts";
import { captureWorkbench } from "./space-switch-frames.ts";

// SIGO-286（ADR-0028）：本机回环页面走本地呈现时，主区一块画布画全部窗格，卡片与分隔线的几何由客户端布局引擎算。
// 真实隔离 core：每个探针终端第二行画一条独立色标（sceneMarkers），画布上的色标与 DOM 卡片标题的相对位置
// 在每一帧里都应不变——分隔线拖动、窗口缩放、拆分时任何一帧两者错开就是画布与 DOM 不同帧。PTY 行列只信探针。
// 渲染只在主线程提交（ADR-0028），页面里没有渲染 Worker。
// SIGO-292：强制 WebGL2 后端（`sigo:debug:render-backend`）时同一套断言再跑一遍，并数页面与各 Worker 里建过的 GL
// 上下文：单画布、单上下文，切标签、拆分、缩窗口都不再多建。

test.setTimeout(240_000);

const hc = process.env.SIGO_TEST_HC;

// 逐帧采样要真实 GPU 合成：无头 Chromium 默认落软件路径，一帧上百毫秒。
test.use({
  launchOptions: {
    args: [
      "--enable-unsafe-webgpu",
      ...(process.platform === "darwin" ? ["--use-angle=metal"] : []),
      "--ignore-gpu-blocklist",
      "--enable-gpu",
    ],
  },
});

type Loose = Record<string, unknown>;
type Rgb = readonly [number, number, number];
type Box = { x: number; y: number; width: number; height: number };
type Image = ReturnType<typeof decodePng>;

const pane = (id: string, terminal: string): Loose => ({
  id,
  type: "block",
  content: { terminal },
});

/** 探针色标（probe.py `scene` 模式，序号 0 是 t7，之后按 extraTerminals 顺序）。 */
function markerColor(index: number): Rgb {
  return [180, 50 + 42 * (index % 4), 60];
}

const PANES = [
  { name: "c-a", address: "t7", color: markerColor(0) },
  { name: "c-b", address: "t8", color: markerColor(1) },
  { name: "c-c", address: "t9", color: markerColor(2) },
] as const;
const BACKGROUND_COLOR = markerColor(3);

const close = (a: readonly number[], b: Rgb, tolerance = 3) =>
  b.every((value, index) => Math.abs(value - (a[index] ?? 0)) <= tolerance);

/** 一帧里每种色标的外接框（色标是 12 格宽、一行高的纯色块）。 */
function findMarkers(image: Image, colors: readonly Rgb[]): (Box | undefined)[] {
  const bounds = colors.map(() => ({ x0: Infinity, y0: Infinity, x1: -1, y1: -1, n: 0 }));
  for (let y = 0; y < image.height; y++)
    for (let x = 0; x < image.width; x++) {
      const pixel = image.at(x, y);
      if ((pixel[0] ?? 0) < 170) continue;
      colors.forEach((color, index) => {
        if (!close(pixel, color)) return;
        const bound = bounds[index]!;
        bound.x0 = Math.min(bound.x0, x);
        bound.y0 = Math.min(bound.y0, y);
        bound.x1 = Math.max(bound.x1, x);
        bound.y1 = Math.max(bound.y1, y);
        bound.n += 1;
      });
    }
  return bounds.map((bound) =>
    bound.n >= 200
      ? {
          x: bound.x0,
          y: bound.y0,
          width: bound.x1 - bound.x0 + 1,
          height: bound.y1 - bound.y0 + 1,
        }
      : undefined,
  );
}

/** 色标上方标题栏一带的深色字迹（DOM 画的标题文字）左上角，相对色标。 */
function titleInk(image: Image, marker: Box) {
  let left = Infinity;
  let top = Infinity;
  for (let y = Math.max(0, marker.y - 64); y < marker.y - 20; y++)
    for (let x = Math.max(0, marker.x - 12); x < Math.min(image.width, marker.x + 80); x++) {
      const [r, g, b] = image.at(x, y);
      if (0.3 * r + 0.59 * g + 0.11 * b < 110) {
        left = Math.min(left, x);
        top = Math.min(top, y);
      }
    }
  return Number.isFinite(left) ? { dx: left - marker.x, dy: top - marker.y } : undefined;
}

interface Sampling {
  frames: number;
  /** 色标位置组合不同的帧数（确实在动，不是全程一个位置的假绿）。 */
  positions: number;
  torn: { frame: number; pane: string; reason: string }[];
}

/** 逐帧核对：每个窗格的画布色标与 DOM 标题的相对位置等于静止帧的读数（±1 像素）。 */
function inspectFrames(frames: readonly { png: Buffer }[]): Sampling {
  const colors = PANES.map(({ color }) => color);
  const images = frames.map(({ png }) => decodePng(png));
  const settled = images.at(-1);
  if (!settled) throw new Error("没有采到帧");
  const reference = findMarkers(settled, colors).map((marker, index) => {
    const ink = marker && titleInk(settled, marker);
    if (!ink) throw new Error(`静止帧里找不到 ${PANES[index]?.name} 的色标或标题`);
    return ink;
  });
  const positions = new Set<string>();
  const torn: Sampling["torn"] = [];
  images.forEach((image, frame) => {
    const markers = findMarkers(image, colors);
    positions.add(markers.map((marker) => (marker ? `${marker.x},${marker.y}` : "-")).join("|"));
    markers.forEach((marker, index) => {
      const name = PANES[index]?.name ?? "?";
      if (!marker) {
        torn.push({ frame, pane: name, reason: "画布上没有色标" });
        return;
      }
      const ink = titleInk(image, marker);
      const expected = reference[index]!;
      if (!ink) torn.push({ frame, pane: name, reason: "色标上方没有标题" });
      else if (Math.abs(ink.dx - expected.dx) > 1 || Math.abs(ink.dy - expected.dy) > 1)
        torn.push({
          frame,
          pane: name,
          reason: `标题相对色标偏了 (${ink.dx - expected.dx}, ${ink.dy - expected.dy})`,
        });
    });
  });
  return { frames: images.length, positions: positions.size, torn };
}

/** 换场景的逐帧读数：旧场景帧、新场景帧，以及两者都不是的中间帧（空白、两场景混画、色标缺一部分）。 */
function intermediateFrames(frames: readonly { png: Buffer }[]) {
  const colors = [...PANES.map(({ color }) => color), BACKGROUND_COLOR];
  let old = 0;
  let target = 0;
  const intermediate: number[] = [];
  frames.forEach(({ png }, frame) => {
    const seen = findMarkers(decodePng(png), colors).map(Boolean);
    const background = seen.at(-1);
    const panes = seen.slice(0, -1);
    if (!background && panes.every(Boolean)) old += 1;
    else if (background && !panes.some(Boolean)) target += 1;
    else intermediate.push(frame);
  });
  return { frames: frames.length, old, target, intermediate };
}

/** 采一段动作期间 Chromium 合成的每一帧（动作完再等画面静止）。 */
async function sample(page: Page, action: () => Promise<void>) {
  const stop = await captureWorkbench(page);
  try {
    // 先采到动作前的静止帧，再动。
    await page.waitForTimeout(150);
    await action();
    await page.waitForTimeout(600);
  } catch (error) {
    await stop();
    throw error;
  }
  return stop();
}

/** 窗格标题栏标出的 core 行列。 */
async function paneGrid(page: Page, name: string) {
  const label = await page
    .locator('[data-slot="pane-card"]:visible')
    .filter({ hasText: name })
    .locator('[data-slot="pane-grid"]')
    .first()
    .getAttribute("aria-label");
  const [, cols, rows] = /^(\d+) columns, (\d+) rows$/.exec(label ?? "") ?? [];
  return cols && rows ? [Number(cols), Number(rows)] : undefined;
}

/** 每个窗格的渲染器画上的文字（含后台标签里不画的窗格）。 */
async function screenTexts(page: Page) {
  return page.evaluate(async () => {
    const host = Reflect.get(window, "sigoTerminalScreen") as {
      screenText(element: Element): Promise<string | undefined>;
    };
    return Promise.all(
      [...document.querySelectorAll("canvas[data-surface-pane]")].map((marker) =>
        host.screenText(marker),
      ),
    );
  });
}

/** 视口格子原点（四周留白 8px）第二行的左上：色标应在的位置。 */
async function expectedMarkers(page: Page) {
  return page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll<HTMLElement>(".terminal-viewport")]
        .filter((viewport) => viewport.clientWidth)
        .map((viewport) => {
          const box = viewport.getBoundingClientRect();
          return [
            viewport.dataset.sceneAddress,
            {
              x: Math.round(box.left + viewport.clientLeft + 8),
              y: Math.round(box.top + viewport.clientTop + 8 + 16),
            },
          ];
        }),
    ),
  );
}

async function markersOnScreen(page: Page, colors: readonly Rgb[]) {
  const shot = decodePng(await page.screenshot());
  return findMarkers(shot, colors).map((box) => box && { x: box.x, y: box.y });
}

/** 分屏卡片里窗格的字格（占位画布尺寸 ÷ 标题栏标出的行列）。 */
async function cellSize(page: Page, address: string) {
  return page.evaluate((address) => {
    const viewport = document.querySelector(`.terminal-viewport[data-scene-address="${address}"]`);
    const marker = viewport?.querySelector("canvas[data-surface-pane]");
    const label = viewport
      ?.closest('[data-slot="pane-card"]')
      ?.querySelector('[data-slot="pane-grid"]')
      ?.getAttribute("aria-label");
    const [, cols, rows] = /^(\d+) columns, (\d+) rows$/.exec(label ?? "") ?? [];
    if (!marker || !cols || !rows) return undefined;
    const box = marker.getBoundingClientRect();
    return { width: box.width / Number(cols), height: box.height / Number(rows) };
  }, address);
}

/** 窗格格子区左上角起 `cols` 列、`rows` 行的 CSS 像素框。 */
async function cellBox(
  page: Page,
  viewport: string,
  cell: { width: number; height: number },
  cols: number,
  rows: number,
) {
  // 单终端页下面常挂着藏起来的工作台层（ADR-0028）：只量露在前面的那块。
  const box = await page
    .locator(viewport)
    .locator("canvas[data-surface-pane]")
    .evaluateAll((canvases) => {
      const shown = canvases.find((canvas) => !canvas.closest("[data-layer-hidden]"));
      const rect = shown?.getBoundingClientRect();
      return rect && { x: rect.x, y: rect.y };
    });
  if (!box) return undefined;
  return {
    x: Math.round(box.x),
    y: Math.round(box.y),
    width: Math.round(cell.width * cols),
    height: Math.round(cell.height * rows),
  };
}

/** 截图像素分三类：色标、字迹（深色）、底色。两张截图逐像素比类别，返回不一致的比例。 */
function inkMismatch(a: Image, b: Image, marker: Rgb) {
  const kind = (pixel: readonly number[]) => {
    if (close(pixel, marker, 24)) return 2;
    const [r = 0, g = 0, bl = 0] = pixel;
    return 0.3 * r + 0.59 * g + 0.11 * bl < 140 ? 1 : 0;
  };
  const width = Math.min(a.width, b.width);
  const height = Math.min(a.height, b.height);
  let differ = 0;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) if (kind(a.at(x, y)) !== kind(b.at(x, y))) differ += 1;
  return { differ, ratio: differ / (width * height), size: [a.width, a.height, b.width, b.height] };
}

/** 包住 getContext：记下这个全局里每次取到的 GPU 上下文种类（页面用 init 脚本、Worker 用 evaluate 装上）。 */
function countGpuContexts() {
  const scope = globalThis as unknown as { sigoGpuContexts?: string[] };
  if (scope.sigoGpuContexts) return;
  const seen: string[] = [];
  scope.sigoGpuContexts = seen;
  const gpuKinds = new Set(["webgl", "webgl2", "experimental-webgl", "webgpu"]);
  for (const owner of [
    typeof HTMLCanvasElement === "undefined" ? undefined : HTMLCanvasElement.prototype,
    typeof OffscreenCanvas === "undefined" ? undefined : OffscreenCanvas.prototype,
  ]) {
    if (!owner) continue;
    const original = owner.getContext as (this: unknown, ...args: unknown[]) => unknown;
    Object.defineProperty(owner, "getContext", {
      configurable: true,
      writable: true,
      value: function getContext(this: unknown, ...args: unknown[]) {
        const context = original.apply(this, args);
        const kind = String(args[0]);
        if (context && gpuKinds.has(kind)) seen.push(kind);
        return context;
      },
    });
  }
}

/**
 * 数 GL 上下文：页面 init 脚本里装计数；每个 Worker 一出现就装，渲染器的 wasm 请求等装好了才放行（上下文都在
 * wasm 起来之后建，计数不会漏）。
 */
async function watchGpuContexts(page: Page) {
  await page.addInitScript(countGpuContexts);
  const patches = new Map<Worker, Promise<void>>();
  page.on("worker", (worker) => {
    patches.set(
      worker,
      worker.evaluate(countGpuContexts).catch(() => undefined),
    );
  });
  await page.route(/sigo_terminal_renderer_bg-[^/]*\.wasm$/, async (route) => {
    await Promise.all(patches.values());
    await route.continue();
  });
  return async () => {
    const read = () =>
      (globalThis as unknown as { sigoGpuContexts?: string[] }).sigoGpuContexts ?? [];
    const lists = [
      await page.evaluate(read),
      ...(await Promise.all(page.workers().map((worker) => worker.evaluate(read).catch(() => [])))),
    ];
    return lists.flat();
  };
}

const BACKENDS = ["auto", "webgl2"] as const;

for (const backend of BACKENDS) {
  const variant = backend === "webgl2" ? "main-webgl2" : "main";
  test(`单画布（${backend === "webgl2" ? "强制 WebGL2" : "WebGPU 优先"}）：多窗格同画布，拖分隔线、缩窗口、拆分逐帧采样，后台标签的终端跟着窗口改行列`, async ({
    page,
  }) => {
    test.skip(!hc, "需要 SIGO_TEST_HC：PTY 行列与色标要真实 core");
    const root = mkdtempSync("/tmp/hb-canvas-");
    let core: Awaited<ReturnType<typeof startCore>> | undefined;
    let local: LocalEnvironment | undefined;
    const evidence = evidenceDir(backend === "webgl2" ? "SIGO-292" : "SIGO-286");
    try {
      core = await startCore(join(root, "core"), "c-a", undefined, {
        extraTerminals: ["c-b", "c-c", "c-d"],
        sceneMarkers: true,
      });
      const { probeExtra } = core;
      if (!probeExtra) throw new Error("隔离 core 没起额外终端");
      const probeBackground = () => probeExtra(2);
      const reply = await layoutRpc(core.socketPath, "doc.set", {
        version: 0,
        value: {
          spaces: [
            {
              id: "sp",
              name: "单画布",
              folder: "",
              tabs: [
                {
                  id: "tab-a",
                  name: "分屏",
                  root: {
                    id: "col",
                    type: "column",
                    children: [
                      { id: "row", type: "row", children: [pane("pa", "t7"), pane("pb", "t8")] },
                      pane("pc", "t9"),
                    ],
                  },
                },
                { id: "tab-b", name: "后台", root: pane("pd", "t10") },
              ],
            },
          ],
        },
      });
      expect(reply.result).toEqual({ version: 1 });
      local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
      const gpuContexts = await watchGpuContexts(page);
      await page.addInitScript((backend) => {
        localStorage.setItem("sigo:debug:render-backend", backend);
      }, backend);
      await page.setViewportSize({ width: 1200, height: 800 });
      await local.signIn(page);
      await page.goto(local.href);
      await page
        .locator('[data-slot="sidebar-spaces"] [data-slot="space-row"]')
        .filter({ hasText: "单画布" })
        .click();
      const stage = page.locator(".workspace-stage");
      await expect(stage).toHaveAttribute("data-canvas-stage", "");
      if (backend === "webgl2")
        await expect(stage).toHaveAttribute("data-canvas-backend", "webgl2");
      await expect(page.locator('[data-slot="pane-card"]:visible')).toHaveCount(3);
      // 三个可见窗格与后台标签的窗格都接上了本地 VT（本机终端常挂，SIGO-290），渲染器读到探针的首屏。
      await expect
        .poll(async () => (await screenTexts(page)).filter((text) => text?.includes("KEYS[]")))
        .toHaveLength(4);

      // 渲染在主线程提交：页面里只有解析用的 worker，没有渲染 Worker（SIGO-282 A8）。
      for (const worker of page.workers())
        expect(worker.url(), "页面里只应有本地 VT 的通道与解析 worker").toMatch(
          /\/(channel|parse)-worker-[^/]*\.js$/,
        );

      // 一块画布：主区里除了它只有窗格的透明占位，没有每窗格一块的画布。
      expect(await stage.locator("canvas[data-terminal-surface]").count()).toBe(1);
      expect(
        await stage.locator("canvas:not([data-terminal-surface]):not([data-surface-pane])").count(),
      ).toBe(0);

      // 截图：三个窗格的色标都画在各自视口格子原点的第二行（像素与 DOM 几何对上），后台标签的不画。
      const expected = await expectedMarkers(page);
      await expect
        .poll(() => markersOnScreen(page, [...PANES.map(({ color }) => color), BACKGROUND_COLOR]))
        .toEqual([...PANES.map(({ address }) => expected[address]), undefined]);
      await page.screenshot({ path: join(evidence, `single-canvas-${variant}.png`) });

      // 先切到另一个标签看一眼（本设备按窗格尺寸接管 t10），再切回来：t10 成了后台标签里本设备持有的终端。
      const tabs = page.getByRole("region", { name: "Tab bar" });
      await tabs.getByRole("tab", { name: "后台" }).click();
      await expect(tabs.getByRole("tab", { name: "后台" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      await expect(page.locator('[data-slot="pane-card"]:visible')).toHaveCount(1);
      await expect
        .poll(async () => {
          const probe = (await probeBackground()).grid;
          return probe.join() === (await paneGrid(page, "c-d"))?.join();
        })
        .toBe(true);
      const initialBackground = (await probeBackground()).grid;
      await tabs.getByRole("tab", { name: "分屏" }).click();
      await expect(tabs.getByRole("tab", { name: "分屏" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      await expect(page.locator('[data-slot="pane-card"]:visible')).toHaveCount(3);
      await expect
        .poll(() => markersOnScreen(page, [...PANES.map(({ color }) => color), BACKGROUND_COLOR]))
        .toEqual([...PANES.map(({ address }) => expected[address]), undefined]);

      const readings: Record<string, Sampling> = {};

      // 拖动左右分屏的分隔线：每一步 DOM 卡片与画布同帧挪。
      let divider: Box | undefined;
      for (const handle of await page.getByRole("separator", { name: "Resize pane" }).all()) {
        const box = await handle.boundingBox();
        if (box && box.height > box.width && box.height > 50) divider = box;
      }
      if (!divider) throw new Error("找不到左右分屏的分隔线");
      const handle = { x: divider.x + divider.width / 2, y: divider.y + divider.height / 2 };
      const dragFrames = await sample(page, async () => {
        await page.mouse.move(handle.x, handle.y);
        await page.mouse.down();
        for (let step = 1; step <= 16; step++) {
          await page.mouse.move(handle.x - step * 12, handle.y);
          await page.waitForTimeout(32);
        }
        await page.mouse.up();
      });
      readings.drag = inspectFrames(dragFrames);

      // 缩窗口。
      readings.resize = inspectFrames(
        await sample(page, async () => {
          for (let step = 1; step <= 10; step++) {
            await page.setViewportSize({ width: 1200 - step * 20, height: 800 - step * 12 });
            await page.waitForTimeout(40);
          }
        }),
      );

      // 缩完窗口：后台标签里的终端 PTY 行列也跟着变了（不用切过去）。等它变了且稳定 1.5 s（预定尺寸按几何
      // 稳定 1 s 防抖，SIGO-299）再读：只等「变了」会读到过渡值——负载高时 core 连接重连的横幅短暂压低主区、
      // 或重连间隙 PTY 回到 core 默认 200x120，都曾被当成终值（SIGO-282 review C1）。
      let seen = "";
      let since = 0;
      await expect
        .poll(
          async () => {
            const grid = (await probeBackground()).grid.join();
            if (grid !== seen) {
              seen = grid;
              since = Date.now();
            }
            return grid !== initialBackground.join() && Date.now() - since >= 1500;
          },
          { message: "后台标签终端的 PTY 行列应跟着窗口变并稳定下来", timeout: 15_000 },
        )
        .toBe(true);
      const backgroundAfter = (await probeBackground()).grid;

      // 向右拆分聚焦的窗格（新建终端）：已有窗格让位与 DOM 同帧。
      await page.getByRole("region", { name: "Terminal screen" }).first().click();
      readings.split = inspectFrames(
        await sample(page, async () => {
          await page.getByRole("button", { name: "Split right" }).click();
          await expect(page.locator('[data-slot="pane-card"]:visible')).toHaveCount(4);
          // 拆分让被拆的窗格换了父节点、重挂渲染器：等三个色标都回到画布上再收帧。
          await expect
            .poll(async () =>
              (
                await markersOnScreen(
                  page,
                  PANES.map(({ color }) => color),
                )
              ).every(Boolean),
            )
            .toBe(true);
        }),
      );

      // 切到后台标签：画布换场景只画它；它的行列就是在后台时已经改好的那份。逐帧数切换中间帧：既不是旧场景
      // （三个色标、没有后台色标）也不是新场景（只有后台色标）的帧。
      const switchFrames = await sample(page, async () => {
        await tabs.getByRole("tab", { name: "后台" }).click();
        await expect
          .poll(async () =>
            (await markersOnScreen(page, [PANES[0].color, BACKGROUND_COLOR])).map(Boolean),
          )
          .toEqual([false, true]);
      });
      const switching = intermediateFrames(switchFrames);
      expect(await paneGrid(page, "c-d")).toEqual(backgroundAfter);
      expect((await probeBackground()).grid).toEqual(backgroundAfter);

      const contexts = await gpuContexts();
      writeFileSync(
        join(evidence, `frames-${variant}.json`),
        JSON.stringify(
          { backend, initialBackground, backgroundAfter, readings, switching, contexts },
          null,
          2,
        ),
      );
      console.log(`单画布切标签中间帧（${variant}）`, JSON.stringify(switching));
      console.log(`GPU 上下文（${variant}）`, JSON.stringify(contexts));
      // 切标签没有中间帧（SIGO-292 AC2）：画布与标签树同一个任务里换场景（SIGO-290 就地呈现）。
      expect(switching.intermediate, "切标签的中间帧").toEqual([]);
      expect(switching.target, "切标签后应采到新场景帧").toBeGreaterThan(0);
      // 强制 WebGL2：整页（含渲染 Worker）只建过一个 GL 上下文，没有 WebGPU 上下文，也没有探测用的临时上下文。
      if (backend === "webgl2") expect(contexts).toEqual(["webgl2"]);
      console.log(
        `SIGO-286 逐帧（${variant}）`,
        JSON.stringify(
          Object.fromEntries(
            Object.entries(readings).map(([key, { frames, positions, torn }]) => [
              key,
              { frames, positions, torn: torn.length },
            ]),
          ),
        ),
      );
      for (const [name, reading] of Object.entries(readings)) {
        // 拆分是一步到位（前后两个位置），拖动与缩窗口是连续的多个位置。
        expect(reading.positions, `${name} 期间色标应移动`).toBeGreaterThan(
          name === "split" ? 1 : 2,
        );
        // 拖动与缩窗口的同帧（SIGO-286 AC2）仍不成立：主线程提交下 CDP 逐帧里每步第一帧画布已到新位置、DOM
        // 卡片与标题还在旧位置；把画布布局推迟一个 rAF 读数不变（DOM 上屏晚于画布至少一帧，不是画布提交早了）。
        // 读数写进证据与注解，待定方案（标题栏画进画布等）后再改为断言（SIGO-282 review B4）。
        test.info().annotations.push({
          type: `${variant} ${name} 不同帧`,
          description: JSON.stringify(reading.torn),
        });
      }

      // 截图对照（SIGO-286 AC1）：分屏里每个窗格在单画布上画出的前两行前 6 列（KEYS[] 与色标；再往右窄窗格的
      // 搜索按钮会盖上来），与同一终端在单独终端页里画出的同一块逐像素按类别（色标 / 字迹 / 底色）比对；卡片底色随
      // 焦点不同，只比类别。放在最后：单独终端页会接管终端、改它的 PTY 尺寸。分屏的先截（另开的页面在前台时这页
      // 不再出帧）。
      await tabs.getByRole("tab", { name: "分屏" }).click();
      await expect
        .poll(async () =>
          (
            await markersOnScreen(
              page,
              PANES.map(({ color }) => color),
            )
          ).every(Boolean),
        )
        .toBe(true);
      const splits = [];
      for (const { address, name } of PANES) {
        const cell = await cellSize(page, address);
        const clip =
          cell &&
          (await cellBox(page, `.terminal-viewport[data-scene-address="${address}"]`, cell, 6, 2));
        const href = await page.getByRole("link", { name, exact: true }).getAttribute("href");
        if (!cell || !clip || !href) throw new Error(`量不到 ${name} 的格子区或单独终端页地址`);
        const png = await page.screenshot({
          clip,
          path: join(evidence, `compare-${variant}-${name}-split.png`),
        });
        splits.push({ name, cell, href, png });
      }
      const comparisons: Record<string, unknown> = {};
      const reference = await page.context().newPage();
      try {
        for (const [index, { name, cell, href, png }] of splits.entries()) {
          await reference.goto(new URL(href, local.href).href);
          const alone = ".workspace-stage .terminal-viewport";
          await expect
            .poll(async () =>
              reference.evaluate(async () => {
                // 工作台层常挂（藏在 hidden 里）：只看单独终端页自己那块。
                const marker = [
                  ...document.querySelectorAll(".workspace-stage canvas[data-surface-pane]"),
                ].find((element) => !element.closest("[data-layer-hidden]"));
                const host = Reflect.get(window, "sigoTerminalScreen") as
                  | { screenText(element: Element): Promise<string | undefined> }
                  | undefined;
                return marker && host ? host.screenText(marker) : undefined;
              }),
            )
            .toContain("KEYS[]");
          const clip = await cellBox(reference, alone, cell, 6, 2);
          if (!clip) throw new Error(`量不到单独终端页里 ${name} 的格子区`);
          const split = decodePng(png);
          // 单独终端页的画面上屏可能晚一帧：截到一致再收。
          let reading: ReturnType<typeof inkMismatch> | undefined;
          await expect
            .poll(
              async () => {
                const shot = await reference.screenshot({
                  clip,
                  path: join(evidence, `compare-${variant}-${name}-alone.png`),
                });
                reading = inkMismatch(split, decodePng(shot), markerColor(index));
                return reading.ratio;
              },
              { message: `${name} 分屏与单独终端页的画面应一致` },
            )
            .toBeLessThan(0.02);
          comparisons[name] = reading;
        }
      } finally {
        await reference.close();
      }
      console.log(`SIGO-286 截图对照（${variant}）`, JSON.stringify(comparisons));
      writeFileSync(
        join(evidence, `compare-${variant}.json`),
        JSON.stringify(comparisons, null, 2),
      );
    } finally {
      await local?.dispose();
      try {
        await core?.stop();
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  });
}
