import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { evidenceDir, layoutRpc, startCore } from "./core-fixture.ts";
import { startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";
import { decodePng } from "./png-pixels.ts";
import {
  cdpSampler,
  launchHeaded,
  sckSampler,
  windowCaptureBinary,
  type FrameSampler,
  type SampledFrame,
} from "./window-frames.ts";

// SIGO-290（ADR-0028）：本机终端全部常挂，Space / Tab / Inbox 切换就地呈现。真实隔离 core，每个探针终端第二行一条
// 独立色标（sceneMarkers continuous，第四行每 150 ms 一个 TICK）。逐帧采样：侧栏（或标签栏）的选中底色与主区色标在
// 同一帧换过去，主区没有中间帧（旧场景、新场景之外的帧：空白、混画、缺色标）。读数分首次与回访。
// 两把尺：CDP screencast（默认）与 ScreenCaptureKit 录有头窗口（`SIGO_TEST_WINDOW_CAPTURE`，独立对照）。

test.setTimeout(300_000);

const hc = process.env.SIGO_TEST_HC;
const GPU_ARGS = [
  "--enable-unsafe-webgpu",
  ...(process.platform === "darwin" ? ["--use-angle=metal"] : []),
  "--ignore-gpu-blocklist",
  "--enable-gpu",
];
test.use({ launchOptions: { args: GPU_ARGS } });

type Rgb = readonly [number, number, number];
type Image = ReturnType<typeof decodePng>;
type Point = { x: number; y: number };

/** 探针色标（probe.py：序号 < 4 偏红，其余偏蓝）；序号 0 是 t7，之后按 extraTerminals 顺序。 */
function markerColor(index: number): Rgb {
  return index < 4 ? [180, 50 + 42 * (index % 4), 60] : [35, 50 + 42 * (index % 4), 190];
}
/** Inbox 里那个 agent 终端自己画的色标。 */
const ASK_COLOR: Rgb = [90, 200, 120];
const COLORS: Rgb[] = [0, 1, 2, 3, 4].map(markerColor).concat([ASK_COLOR]);
const SCENES = {
  a1: [0, 1],
  a2: [2],
  b1: [3],
  b2: [4],
  b3: [5],
} as const;
type Scene = keyof typeof SCENES;

const pane = (id: string, terminal: string) => ({ id, type: "block", content: { terminal } });

/** 主区（侧栏右边）里出现了哪些色标（每种至少 200 个像素）。 */
function markersIn(image: Image, left: number): boolean[] {
  const counts = COLORS.map(() => 0);
  for (let y = 0; y < image.height; y += 1)
    for (let x = left; x < image.width; x += 1) {
      const [r, g, b] = image.at(x, y);
      for (let index = 0; index < COLORS.length; index += 1) {
        const color = COLORS[index]!;
        if (
          Math.abs(r - color[0]) <= 3 &&
          Math.abs(g - color[1]) <= 3 &&
          Math.abs(b - color[2]) <= 3
        ) {
          counts[index]! += 1;
          break;
        }
      }
    }
  return counts.map((count) => count >= 200);
}

const distance = (a: readonly number[], b: readonly number[]) =>
  Math.max(...a.map((value, index) => Math.abs(value - (b[index] ?? 0))));

interface SwitchReading {
  name: string;
  visit: "first" | "revisit";
  frames: number;
  /** 松开到首个变化帧（侧栏或主区，毫秒）。 */
  firstChangeMs: number | undefined;
  /** 松开到主区首个新场景帧。 */
  mainMs: number | undefined;
  /** 松开到选中态写进 DOM（MutationObserver，页面内计时）。 */
  selectionMs?: number | undefined;
  /** 页面内逐帧核对的异常帧：可见窗格画面没贴着视口顶，或出现「完整画面」。 */
  blanks?: string[];
  /** 选中态首次换过去的帧与主区首个新场景帧是否同一帧。 */
  sameFrame: boolean;
  /** 选中态与主区不一致的帧数。 */
  splitFrames: number;
  /** 主区中间帧：新旧之外，或出现新场景后又回到旧场景。 */
  intermediate: number[];
  /** 逐帧：主区 / 选中态（old / new / mid）与相对松开的毫秒。 */
  timeline: string[];
}

/** 逐帧判定一次切换。`indicators` 是选中态会变的两个点（旧选中、新选中），按页面 CSS 坐标。 */
function inspectSwitch(
  frames: readonly SampledFrame[],
  sampler: FrameSampler,
  from: readonly number[],
  to: readonly number[],
  indicators: readonly Point[],
  left: number,
  released: number,
): Omit<SwitchReading, "name" | "visit"> {
  const images = frames.map(({ png }) => decodePng(png));
  const first = images[0];
  if (!first) throw new Error("没有采到帧");
  const at = (image: Image, point: Point) =>
    image.at(Math.round(point.x + sampler.offset.x), Math.round(point.y + sampler.offset.y));
  const base = indicators.map((point) => at(first, point));
  const states = images.map((image) => {
    const seen = markersIn(image, left + sampler.offset.x);
    const fromSeen = from.every((index) => seen[index]);
    const toSeen = to.every((index) => seen[index]);
    const fromAny = from.some((index) => seen[index]);
    const toAny = to.some((index) => seen[index]);
    const main = fromSeen && !toAny ? "old" : toSeen && !fromAny ? "new" : "mid";
    // 选中态看旧选中的那一行 / 标签：它没被鼠标悬停，底色从「选中」变回普通即是换过去了（新目标在鼠标下，
    // 悬停底色与选中底色可能分不开）。
    const [previous] = indicators;
    const side =
      previous && distance(at(image, previous), base[0]!) > 6 ? ("new" as const) : ("old" as const);
    return { main, side };
  });
  const firstChange = states.findIndex(({ main, side }) => main !== "old" || side !== "old");
  const firstMain = states.findIndex(({ main }) => main === "new");
  const firstSide = states.findIndex(({ side }) => side === "new");
  const intermediate: number[] = [];
  let reached = false;
  states.forEach(({ main }, index) => {
    if (main === "new") reached = true;
    if (
      index >= Math.max(firstChange, 0) &&
      firstChange >= 0 &&
      (main === "mid" || (reached && main === "old"))
    )
      intermediate.push(index);
  });
  const time = (index: number) => (index >= 0 ? frames[index]!.time - released : undefined);
  return {
    frames: frames.length,
    firstChangeMs: time(firstChange),
    mainMs: time(firstMain),
    sameFrame: firstMain >= 0 && firstMain === firstSide,
    splitFrames: states.filter(({ main, side }) => main !== "mid" && main !== side).length,
    intermediate,
    timeline: states.map(
      ({ main, side }, index) => `${main}/${side}@${Math.round(frames[index]!.time - released)}`,
    ),
  };
}

/** 页面里最近一次指针松开的墙钟时间（epoch 毫秒）。 */
async function lastRelease(page: Page): Promise<number> {
  return page.evaluate(() => (Reflect.get(window, "__releases") as number[]).at(-1) ?? 0);
}

/** 松开之后 `ms` 毫秒内的异常帧（空白、错位或出现「完整画面」）。 */
async function blankFrames(page: Page, released: number, ms = 600): Promise<string[]> {
  return page.evaluate(
    ([after, span]) =>
      (Reflect.get(window, "__blanks") as [number, string][])
        .filter(([time]) => time >= after && time <= after + span)
        .map(([time, what]) => `${Math.round(time - after)}ms ${what}`),
    [released, ms] as const,
  );
}

/** 松开之后选中态第一次写进 DOM 的毫秒数。 */
async function selectionWritten(page: Page, released: number): Promise<number | undefined> {
  const written = await page.evaluate(
    (after) => (Reflect.get(window, "__selections") as number[]).find((time) => time >= after),
    released,
  );
  return written === undefined ? undefined : written - released;
}

async function center(selector: ReturnType<Page["locator"]>): Promise<Point> {
  const box = await selector.boundingBox();
  if (!box) throw new Error("元素不可见");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** 选中态取样点：行或标签左侧内边距里（不压文字、图标）。 */
async function padPoint(selector: ReturnType<Page["locator"]>): Promise<Point> {
  const box = await selector.boundingBox();
  if (!box) throw new Error("元素不可见");
  return { x: box.x + 3, y: box.y + box.height / 2 };
}

interface Workbench {
  core: Awaited<ReturnType<typeof startCore>>;
  local: LocalEnvironment;
  root: string;
  /** 各终端探针的 PTY 行列（t7..t11）。 */
  grids(): Promise<string[]>;
  ticks(): Promise<number[]>;
}

/** 起隔离 core、写布局：甲（甲一分屏 t7|t8、甲二 t9）、乙（乙一 t10、乙二 t11、乙三 Inbox agent）[、丙刷屏]。 */
async function startWorkbench(flood: boolean): Promise<Workbench> {
  const root = mkdtempSync("/tmp/hb-switch-");
  const core = await startCore(join(root, "core"), "a-1", undefined, {
    extraTerminals: ["a-2", "a-3", "b-1", "b-2"],
    sceneMarkers: "continuous",
    floods: flood ? [{ name: "flood", history: 2000, rate: 25 * 1024 * 1024 }] : [],
  });
  const env = { ...process.env, HC_SOCKET: core.socketPath };
  // 上报 agent 状态（OSC 7501 blocked）的终端：Inbox 里出现一行，点它切到所在的 Space / 标签 / 窗格。
  const script = join(root, "ask.py");
  writeFileSync(
    script,
    [
      "import sys, time",
      `sys.stdout.write('\\x1b[2J\\x1b[HASK\\r\\n\\x1b[48;2;${ASK_COLOR.join(";")}m' + ' ' * 12 + '\\x1b[0m')`,
      "sys.stdout.write('\\x1b]7501;state=blocked:kind=question\\x1b\\\\')",
      "sys.stdout.flush()",
      "time.sleep(3600)",
    ].join("\n"),
  );
  const { address: ask } = JSON.parse(
    execFileSync(
      hc!,
      ["run", "--bg", "--no-parent", "--no-notify", "--name", "ask", "python3", script],
      { env, encoding: "utf8" },
    ),
  ) as { address: string };
  const [a2, a3, b1, b2] = core.extraAddresses ?? [];
  const reply = await layoutRpc(core.socketPath, "doc.set", {
    version: 0,
    value: {
      spaces: [
        {
          id: "sa",
          name: "甲",
          folder: "",
          tabs: [
            {
              id: "a1",
              name: "甲一",
              root: { id: "ra", type: "row", children: [pane("pa1", "t7"), pane("pa2", a2!)] },
            },
            { id: "a2", name: "甲二", root: pane("pa3", a3!) },
          ],
        },
        {
          id: "sb",
          name: "乙",
          folder: "",
          tabs: [
            { id: "b1", name: "乙一", root: pane("pb1", b1!) },
            { id: "b2", name: "乙二", root: pane("pb2", b2!) },
            { id: "b3", name: "乙三", root: pane("pb3", ask) },
          ],
        },
        ...(flood
          ? [
              {
                id: "sc",
                name: "丙",
                folder: "",
                tabs: [{ id: "c1", name: "刷屏", root: pane("pc1", core.floodAddresses[0]!) }],
              },
            ]
          : []),
      ],
    },
  });
  expect(reply.result).toEqual({ version: 1 });
  const local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
  const probes = () =>
    Promise.all([core.probe(), ...[0, 1, 2, 3].map((index) => core.probeExtra!(index))]);
  return {
    core,
    local,
    root,
    grids: async () => (await probes()).map(({ grid }) => grid.join("x")),
    ticks: async () => (await probes()).map(({ tick }) => tick ?? 0),
  };
}

async function openWorkbench(page: Page, workbench: Workbench, thread: string, backend: string) {
  await page.addInitScript(
    ({ thread, backend }) => {
      localStorage.setItem("sigo:local-presentation", "on");
      localStorage.setItem("sigo:render-thread", thread);
      if (backend !== "auto") localStorage.setItem("sigo:render-backend", backend);
      const releases: number[] = [];
      Reflect.set(window, "__releases", releases);
      addEventListener(
        "pointerup",
        (event) => releases.push(performance.timeOrigin + event.timeStamp),
        true,
      );
      // 每帧核对可见窗格：画面第一行贴着视口顶（旧画面从原点画出，没露出大网格底部的空行或历史顶部），
      // 也没有「完整画面」按钮。只记异常帧（时间、窗格地址、画面原点相对视口的偏移、是否有按钮）。
      const blanks: [number, string][] = [];
      Reflect.set(window, "__blanks", blanks);
      const watch = () => {
        for (const viewport of document.querySelectorAll<HTMLElement>(".terminal-viewport")) {
          if (!viewport.offsetParent || viewport.closest("[hidden]")) continue;
          const marker = viewport.querySelector("canvas[data-surface-pane]");
          if (!marker) continue;
          const offset = Math.round(
            marker.getBoundingClientRect().top - viewport.getBoundingClientRect().top,
          );
          const fit = [
            ...(viewport.closest("[data-layout-pane]")?.querySelectorAll("button") ?? []),
          ].some((button) => button.textContent === "完整画面");
          if (Math.abs(offset) > 24 || fit)
            blanks.push([
              performance.timeOrigin + performance.now(),
              `${viewport.dataset.sceneAddress ?? "?"} offset=${offset}${fit ? " 完整画面" : ""}`,
            ]);
        }
        requestAnimationFrame(watch);
      };
      requestAnimationFrame(watch);
      // 选中态写进 DOM 的时刻（侧栏行、标签的 data-selected 变化），读数用来拆分「React 写选中态」的耗时。
      const selections: number[] = [];
      Reflect.set(window, "__selections", selections);
      new MutationObserver(() =>
        selections.push(performance.timeOrigin + performance.now()),
      ).observe(document, { subtree: true, attributes: true, attributeFilter: ["data-selected"] });
    },
    { thread, backend },
  );
  await page.setViewportSize({ width: 1200, height: 760 });
  await workbench.local.signIn(page);
  await page.goto(workbench.local.href);
  await spaceRow(page, "甲").click();
  await expect(page.locator(".workspace-stage")).toHaveAttribute("data-canvas-stage", thread);
  // 全部本机终端常挂：五个探针加 agent 终端（加刷屏终端）都接上了本地 VT。
  await expect
    .poll(() => page.locator("canvas[data-surface-pane]").count(), { timeout: 30_000 })
    .toBeGreaterThanOrEqual(6);
  await expect(page.locator('[data-slot="pane-card"]:visible')).toHaveCount(2);
  await expect.poll(async () => shownScene(page, await sidebarRight(page))).toBe("a1");
}

const spaceRow = (page: Page, name: string) =>
  page.locator('[data-slot="sidebar-spaces"] [data-slot="space-row"]').filter({ hasText: name });
const tabOf = (page: Page, name: string) =>
  page.getByRole("region", { name: "标签栏" }).getByRole("tab", { name });

/** 屏幕上（截图里）现在是哪个场景。 */
async function shownScene(page: Page, left: number): Promise<Scene | undefined> {
  const seen = markersIn(decodePng(await page.screenshot()), left);
  return (Object.keys(SCENES) as Scene[]).find((scene) =>
    seen.every(
      (present, index) => present === (SCENES[scene] as readonly number[]).includes(index),
    ),
  );
}

async function sidebarRight(page: Page) {
  const box = await page.getByRole("complementary", { name: "侧栏" }).boundingBox();
  return Math.ceil((box?.x ?? 0) + (box?.width ?? 0)) + 2;
}

/** 一次切换：先把鼠标停到目标上（悬停底色不算变化），采样期间按下松开。 */
async function switchOnce(
  page: Page,
  sampler: FrameSampler,
  target: ReturnType<Page["locator"]>,
  oldIndicator: ReturnType<Page["locator"]>,
  from: Scene,
  to: Scene,
): Promise<Omit<SwitchReading, "name" | "visit">> {
  const point = await center(target);
  const indicators = [await padPoint(oldIndicator), await padPoint(target)];
  await page.mouse.move(point.x, point.y);
  await page.waitForTimeout(250);
  const left = await sidebarRight(page);
  const frames = await sampler.sample(async () => {
    await page.mouse.down();
    await page.mouse.up();
  });
  const released = await lastRelease(page);
  const selectionMs = await selectionWritten(page, released);
  // 移开鼠标，下一次取样不带悬停。
  await page.mouse.move(600, 10);
  await expect.poll(() => shownScene(page, left)).toBe(to);
  return {
    ...inspectSwitch(frames, sampler, SCENES[from], SCENES[to], indicators, left, released),
    selectionMs,
    blanks: await blankFrames(page, released),
  };
}

/** 主场景：Space、Tab、Inbox 切换（首次与回访）各采一次；中途核对后台更新与 PTY 尺寸。 */
async function runSwitches(page: Page, sampler: FrameSampler, workbench: Workbench) {
  const readings: SwitchReading[] = [];
  const record = async (
    name: string,
    visit: SwitchReading["visit"],
    run: Promise<Omit<SwitchReading, "name" | "visit">>,
  ) => readings.push({ name, visit, ...(await run) });
  const space = (name: string) => spaceRow(page, name);
  const tab = (name: string) => tabOf(page, name);

  // 本地路径不再走旧的场景交接：切换期间不出现暂存（preparing）、预热、投机挂载的标记。
  await page.evaluate(() => {
    const seen: string[] = [];
    Reflect.set(window, "__oldHandoff", seen);
    const names = ["data-preparing", "data-scene-prewarm", "data-scene-speculative"];
    new MutationObserver((records) => {
      for (const record of records) {
        if (record.attributeName && (record.target as Element).hasAttribute(record.attributeName))
          seen.push(record.attributeName);
        for (const node of record.addedNodes)
          if (node instanceof Element)
            for (const name of names)
              if (node.closest(`[${name}]`) ?? node.querySelector(`[${name}]`)) seen.push(name);
      }
    }).observe(document.body, {
      attributes: true,
      childList: true,
      subtree: true,
      attributeFilter: names,
    });
    for (const name of names) if (document.querySelector(`[${name}]`)) seen.push(name);
  });

  // 后台标签持续更新：甲二从没显示过，它的终端画面（SAB）里的 TICK 跟探针一致。
  const left = await sidebarRight(page);
  await page.waitForTimeout(1200);
  const hiddenTick = await page.evaluate(async () => {
    const host = Reflect.get(window, "sigoTerminalHost") as {
      screenText(element: Element): Promise<string | undefined>;
    };
    const marker = document.querySelector('[data-scene-tab="a2"] canvas[data-surface-pane]');
    const text = marker ? await host.screenText(marker) : undefined;
    return Number(/TICK-(\d+)/.exec(text ?? "")?.[1] ?? -1);
  });
  const probeTick = (await workbench.ticks())[2]!;
  expect(probeTick).toBeGreaterThan(3);
  expect(Math.abs(probeTick - hiddenTick)).toBeLessThanOrEqual(3);

  await record(
    "space 甲→乙",
    "first",
    switchOnce(page, sampler, space("乙"), space("甲"), "a1", "b1"),
  );
  await record(
    "space 乙→甲",
    "revisit",
    switchOnce(page, sampler, space("甲"), space("乙"), "b1", "a1"),
  );
  await record(
    "tab 甲一→甲二",
    "first",
    switchOnce(page, sampler, tab("甲二"), tab("甲一"), "a1", "a2"),
  );
  // 首次显示后 PTY 尺寸由本机按窗格尺寸定下；之后来回切换不再变。
  await page.waitForTimeout(500);
  await record(
    "tab 甲二→甲一",
    "revisit",
    switchOnce(page, sampler, tab("甲一"), tab("甲二"), "a2", "a1"),
  );
  await record(
    "space 甲→乙",
    "revisit",
    switchOnce(page, sampler, space("乙"), space("甲"), "a1", "b1"),
  );
  await record(
    "tab 乙一→乙二",
    "first",
    switchOnce(page, sampler, tab("乙二"), tab("乙一"), "b1", "b2"),
  );
  await record(
    "tab 乙二→乙一",
    "revisit",
    switchOnce(page, sampler, tab("乙一"), tab("乙二"), "b2", "b1"),
  );
  await record(
    "tab 乙一→乙二",
    "revisit",
    switchOnce(page, sampler, tab("乙二"), tab("乙一"), "b1", "b2"),
  );
  await page.waitForTimeout(500);
  const settled = await workbench.grids();
  // Inbox：点 agent 那一行切到乙三（同 Space 的另一个标签），再从甲回来点一次（跨 Space）。
  const inbox = page.locator('[data-slot="inbox-row"]').filter({ hasText: "ask" });
  await expect(inbox).toBeVisible();
  await record("inbox →乙三", "first", switchOnce(page, sampler, inbox, tab("乙二"), "b2", "b3"));
  await record(
    "space 乙→甲",
    "revisit",
    switchOnce(page, sampler, space("甲"), space("乙"), "b3", "a1"),
  );
  await record(
    "inbox 甲→乙三",
    "revisit",
    switchOnce(page, sampler, inbox, space("甲"), "a1", "b3"),
  );
  await record(
    "space 乙→甲",
    "revisit",
    switchOnce(page, sampler, space("甲"), space("乙"), "b3", "a1"),
  );
  // 本机来回切换 PTY 尺寸不变（真实探针）。
  expect(await workbench.grids()).toEqual(settled);
  expect(await shownScene(page, left)).toBe("a1");
  expect(await page.evaluate(() => Reflect.get(window, "__oldHandoff") as string[])).toEqual([]);
  return { readings, settled };
}

// 默认在主线程提交（ADR-0028 2026-12-03 修订）；worker 提交是可配置项，照样核对无中间帧，同帧只记读数。
const CONFIGS = [
  { thread: "main", backend: "auto" },
  { thread: "main", backend: "webgl2" },
  { thread: "worker", backend: "auto" },
] as const;

function summarize(readings: readonly SwitchReading[]) {
  return readings.map(
    ({
      name,
      visit,
      firstChangeMs,
      mainMs,
      selectionMs,
      sameFrame,
      intermediate,
      blanks,
      frames,
      timeline,
    }) => ({
      timeline: timeline.filter((entry) => !/^(old\/old|new\/new)@/.test(entry)),
      name,
      visit,
      firstChangeMs: firstChangeMs && Math.round(firstChangeMs * 10) / 10,
      mainMs: mainMs && Math.round(mainMs * 10) / 10,
      selectionMs: selectionMs && Math.round(selectionMs * 10) / 10,
      sameFrame,
      intermediate: intermediate.length,
      blanks: blanks?.length ?? 0,
      frames,
    }),
  );
}

for (const { thread, backend } of CONFIGS) {
  const variant = `${thread}-${backend}`;
  test(`即时切换（${variant}，CDP 逐帧）：Space、Tab、Inbox 首次与回访同帧、无中间帧，后台持续更新，PTY 尺寸不变`, async ({
    page,
  }) => {
    test.skip(!hc, "需要 SIGO_TEST_HC：色标与 PTY 尺寸要真实 core");
    let workbench: Workbench | undefined;
    try {
      workbench = await startWorkbench(false);
      await openWorkbench(page, workbench, thread, backend);
      const { readings, settled } = await runSwitches(page, cdpSampler(page), workbench);
      const summary = summarize(readings);
      writeFileSync(
        join(evidenceDir("SIGO-290"), `switch-cdp-${variant}.json`),
        JSON.stringify({ thread, backend, settled, summary, readings }, null, 2),
      );
      console.log(`SIGO-290 切换（CDP ${variant}）`, JSON.stringify(summary));
      for (const reading of readings) {
        expect(reading.firstChangeMs, `${reading.name} 有变化帧`).toBeDefined();
        expect(reading.intermediate, `${reading.name} 主区中间帧`).toEqual([]);
        expect(reading.blanks, `${reading.name} 空白或「完整画面」帧`).toEqual([]);
        // 默认的主线程提交：侧栏 / 标签选中态与主区同帧（worker 提交领先 1–4 帧，只记读数）。
        if (thread === "main") expect(reading.sameFrame, `${reading.name} 同帧`).toBe(true);
        test.info().annotations.push({
          type: `${variant} ${reading.name}（${reading.visit}）`,
          description: JSON.stringify({ sameFrame: reading.sameFrame, split: reading.splitFrames }),
        });
      }
    } finally {
      await workbench?.local.dispose();
      try {
        await workbench?.core.stop();
      } finally {
        if (workbench) rmSync(workbench.root, { recursive: true, force: true });
      }
    }
  });
}

for (const thread of ["worker", "main"] as const) {
  test(`即时切换（${thread}，ScreenCaptureKit 录窗口对照）`, async () => {
    test.skip(
      !hc || !windowCaptureBinary,
      "需要 SIGO_TEST_HC 与 SIGO_TEST_WINDOW_CAPTURE（capture.swift）",
    );
    const headed = await launchHeaded(GPU_ARGS);
    let workbench: Workbench | undefined;
    try {
      workbench = await startWorkbench(false);
      const context = await headed.browser.newContext({ reducedMotion: "reduce" });
      const page = await context.newPage();
      await openWorkbench(page, workbench, thread, "auto");
      const sampler = await sckSampler(windowCaptureBinary!, headed.pid, page);
      const { readings, settled } = await runSwitches(page, sampler, workbench);
      const summary = summarize(readings);
      writeFileSync(
        join(evidenceDir("SIGO-290"), `switch-sck-${thread}.json`),
        JSON.stringify({ thread, offset: sampler.offset, settled, summary, readings }, null, 2),
      );
      console.log(`SIGO-290 切换（SCK ${thread}）`, JSON.stringify(summary));
      for (const reading of readings) {
        expect(reading.blanks, `${reading.name} 空白或「完整画面」帧`).toEqual([]);
        if (thread !== "main") continue;
        expect(reading.intermediate, `${reading.name} 主区中间帧`).toEqual([]);
        expect(reading.sameFrame, `${reading.name} 同帧`).toBe(true);
      }
    } finally {
      await headed.close();
      await workbench?.local.dispose();
      try {
        await workbench?.core.stop();
      } finally {
        if (workbench) rmSync(workbench.root, { recursive: true, force: true });
      }
    }
  });
}

test("连续快速点击、前进后退、命令面板只呈现最后意图；25 MB/s 刷屏时切换与其他窗格回显不受影响", async ({
  page,
}) => {
  test.skip(!hc, "需要 SIGO_TEST_HC");
  let workbench: Workbench | undefined;
  try {
    workbench = await startWorkbench(true);
    await openWorkbench(page, workbench, "main", "auto");
    const left = await sidebarRight(page);
    const sampler = cdpSampler(page);
    const url = () => new URL(page.url()).searchParams.get("space");

    // 连点乙、甲、乙：停在乙，地址也是乙。
    const rapid = await sampler.sample(async () => {
      for (const name of ["乙", "甲", "乙"]) {
        const point = await center(spaceRow(page, name));
        await page.mouse.click(point.x, point.y);
      }
    });
    await expect.poll(() => shownScene(page, left)).toBe("b1");
    await expect(spaceRow(page, "乙")).toHaveAttribute("aria-pressed", "true");
    await expect.poll(url).toBe("sb");
    const rapidScenes = rapid.map(({ png }) => {
      const seen = markersIn(decodePng(png), left);
      return (
        (Object.keys(SCENES) as Scene[]).find((scene) =>
          seen.every((p, i) => p === (SCENES[scene] as readonly number[]).includes(i)),
        ) ?? "mid"
      );
    });

    // 后退：回到甲；前进：回到乙。
    await page.goBack();
    await expect.poll(() => shownScene(page, left)).toBe("a1");
    await expect(spaceRow(page, "甲")).toHaveAttribute("aria-pressed", "true");
    await page.goForward();
    await expect.poll(() => shownScene(page, left)).toBe("b1");

    // 命令面板：搜甲回车。
    await page
      .getByRole("complementary", { name: "侧栏" })
      .getByRole("button", { name: "跳转到终端或 Space" })
      .click();
    const palette = page.getByRole("dialog", { name: "命令面板" });
    await palette.getByPlaceholder("搜索终端、Space 或命令").fill("甲");
    await palette.getByRole("option", { name: /^甲/ }).first().click();
    await expect.poll(() => shownScene(page, left)).toBe("a1");
    await expect.poll(url).toBe("sa");

    // 刷屏（丙里的终端常挂、后台持续收字节）：切换照常同帧无中间帧，甲一左窗格的回显 p95 在一帧左右。
    await page.waitForTimeout(1500);
    const before = workbench.core.floodBytes("flood");
    const floodStarted = Date.now();
    const floodReadings: SwitchReading[] = [];
    for (const [target, from, to, old] of [
      ["乙", "a1", "b1", "甲"],
      ["甲", "b1", "a1", "乙"],
    ] as const)
      floodReadings.push({
        name: `flood space →${target}`,
        visit: "revisit",
        ...(await switchOnce(page, sampler, spaceRow(page, target), spaceRow(page, old), from, to)),
      });
    await page.getByRole("region", { name: "终端画面" }).first().click();
    let keys = "";
    const echoes: number[] = [];
    for (let index = 0; index < 30; index += 1) {
      const letter = "abcdefghij"[index % 10]!;
      keys += letter.charCodeAt(0).toString(16);
      echoes.push(await echo(page, letter, `KEYS[${keys}`));
    }
    const floodMiBs =
      (workbench.core.floodBytes("flood") - before) /
      1024 /
      1024 /
      ((Date.now() - floodStarted) / 1000);
    const sorted = echoes.toSorted((a, b) => a - b);
    const reading = {
      rapidScenes,
      flood: summarize(floodReadings),
      floodMiBs: Math.round(floodMiBs * 10) / 10,
      echo: {
        p50: sorted[Math.floor(sorted.length / 2)],
        p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
        n: echoes.length,
      },
    };
    writeFileSync(
      join(evidenceDir("SIGO-290"), "intent-and-flood.json"),
      JSON.stringify({ ...reading, echoes }, null, 2),
    );
    console.log("SIGO-290 意图与刷屏", JSON.stringify(reading));
    // 只呈现最后意图：最后一帧是乙，且中途没有混画帧。
    expect(rapidScenes.at(-1)).toBe("b1");
    expect(rapidScenes.filter((scene) => scene === "mid")).toEqual([]);
    for (const flooded of floodReadings) expect(flooded.intermediate).toEqual([]);
    expect(reading.echo.p95).toBeLessThan(50);
  } finally {
    await workbench?.local.dispose();
    try {
      await workbench?.core.stop();
    } finally {
      if (workbench) rmSync(workbench.root, { recursive: true, force: true });
    }
  }
});

/** 按一次键（合成到焦点输入框），等渲染器画上的文字出现 `expected`，返回毫秒。 */
function echo(page: Page, key: string, expected: string) {
  return page.evaluate(
    async ([key, expected]) => {
      const host = Reflect.get(window, "sigoTerminalHost") as {
        screenText(element: Element): Promise<string | undefined>;
      };
      const input = document.activeElement;
      const marker = input
        ?.closest(".terminal-viewport")
        ?.querySelector("canvas[data-surface-pane]");
      if (!marker || !(input instanceof HTMLElement)) throw new Error("终端没有焦点");
      const begin = performance.now();
      const code = `Key${key.toUpperCase()}`;
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true }),
      );
      input.dispatchEvent(
        new KeyboardEvent("keyup", { key, code, bubbles: true, cancelable: true }),
      );
      for (;;) {
        const text = await host.screenText(marker);
        if (text?.replaceAll("\n", "").includes(expected)) return performance.now() - begin;
        if (performance.now() - begin > 5000) throw new Error(`回显没出现：${expected}`);
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
    },
    [key, expected] as const,
  );
}
