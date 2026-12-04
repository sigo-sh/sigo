import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { requireScreenText } from "./canvas-probes.ts";
import { evidenceDir, layoutRpc, startCore } from "./core-fixture.ts";
import {
  localPresizes,
  localTakes,
  startLocalEnvironment,
  type LocalEnvironment,
} from "./local-environment.ts";
import { decodePng } from "./png-pixels.ts";
import {
  cdpSampler,
  launchHeaded,
  sckSampler,
  windowCaptureBinary,
  type FrameSampler,
  type SampledFrame,
} from "./window-frames.ts";

// SIGO-299（ADR-0016 2026-12-03 修订）：本机 core 的常挂终端在窗口几何稳定后按本设备布局预定 PTY 尺寸（对齐
// herdr-app 的 fit_hidden_tabs），首次点开主区只变一次。真实隔离 core；「另一个以不同尺寸持有终端的客户端」由
// 独立 PTY 里的 `hc attach`（sized-viewer.py）模拟 herdr-app，「另一台 Sigo 设备」是另一个浏览器上下文。
// 终端程序 presize-tui.py 按 PTY 尺寸排版（四边色框 + 右下色块），收到 SIGWINCH 后停 60 ms 再整屏重画。
// 逐帧：CDP screencast，设了 SIGO_TEST_WINDOW_CAPTURE 时再用 ScreenCaptureKit 录有头窗口对照。

test.setTimeout(240_000);

const hc = process.env.SIGO_TEST_HC;
const GPU_ARGS = [
  "--enable-unsafe-webgpu",
  ...(process.platform === "darwin" ? ["--use-angle=metal"] : []),
  "--ignore-gpu-blocklist",
  "--enable-gpu",
];
test.use({ launchOptions: { args: GPU_ARGS } });

const TUI = fileURLToPath(new URL("./presize-tui.py", import.meta.url));
const VIEWER = fileURLToPath(new URL("./sized-viewer.py", import.meta.url));
/** herdr-app 那一端的尺寸。 */
const HERDR: [number, number] = [57, 19];
const VIEWPORT = { width: 1200, height: 760 };
/** 预定尺寸的稳定期（1 s）再留余量。 */
const SETTLE_MS = 2500;

type Grid = [number, number];
interface TuiState {
  grid: Grid;
  winches: number;
}

interface Bench {
  root: string;
  core: Awaited<ReturnType<typeof startCore>>;
  local: LocalEnvironment;
  /** 甲二（A）、乙一（B）、乙二（C）三个全屏程序的地址。 */
  addresses: { a: string; b: string; c: string };
  state(name: "a" | "b" | "c"): TuiState;
  /** 模拟 herdr-app 持有 A、B。 */
  viewers: { a: ChildProcessWithoutNullStreams; b: ChildProcessWithoutNullStreams };
}

const pane = (id: string, terminal: string) => ({ id, type: "block", content: { terminal } });

async function startBench(): Promise<Bench> {
  const root = mkdtempSync("/tmp/hb-presize-");
  const core = await startCore(join(root, "core"), "presize");
  const env = { ...process.env, HC_SOCKET: core.socketPath };
  const run = (name: string, rgb: readonly number[]) =>
    (
      JSON.parse(
        execFileSync(
          hc!,
          [
            "run",
            "--bg",
            "--no-parent",
            "--no-notify",
            "--name",
            name,
            "python3",
            TUI,
            join(root, `${name}.json`),
            ...rgb.map(String),
            "60",
          ],
          { env, encoding: "utf8" },
        ),
      ) as { address: string }
    ).address;
  const addresses = {
    a: run("a", [200, 60, 60]),
    b: run("b", [60, 180, 90]),
    c: run("c", [70, 90, 210]),
  };
  const reply = await layoutRpc(core.socketPath, "doc.set", {
    version: 0,
    value: {
      spaces: [
        {
          id: "sa",
          name: "甲",
          folder: "",
          tabs: [
            { id: "a1", name: "甲一", root: pane("pa1", "t7") },
            { id: "a2", name: "甲二", root: pane("pa2", addresses.a) },
          ],
        },
        {
          id: "sb",
          name: "乙",
          folder: "",
          tabs: [
            { id: "b1", name: "乙一", root: pane("pb1", addresses.b) },
            { id: "b2", name: "乙二", root: pane("pb2", addresses.c) },
          ],
        },
      ],
    },
  });
  expect(reply.result).toEqual({ version: 1 });
  const state = (name: "a" | "b" | "c") =>
    JSON.parse(readFileSync(join(root, `${name}.json`), "utf8")) as TuiState;
  const viewer = async (address: string) => {
    const child = spawn("python3", [VIEWER, hc!, address, String(HERDR[0]), String(HERDR[1])], {
      env,
      cwd: root,
    });
    const [message] = await once(child.stdout, "data");
    expect(String(message).trim()).toBe("ready");
    return child;
  };
  const viewers = { a: await viewer(addresses.a), b: await viewer(addresses.b) };
  await expect.poll(() => state("a").grid).toEqual(HERDR);
  await expect.poll(() => state("b").grid).toEqual(HERDR);
  const local = await startLocalEnvironment({ root, coreSocket: core.socketPath });
  return { root, core, local, addresses, state, viewers };
}

async function stopBench(bench: Bench | undefined) {
  if (!bench) return;
  for (const child of Object.values(bench.viewers)) {
    child.stdin.end();
    await once(child, "exit").catch(() => undefined);
  }
  await bench.local.dispose();
  try {
    await bench.core.stop();
  } finally {
    rmSync(bench.root, { recursive: true, force: true });
  }
}

const spaceRow = (page: Page, name: string) =>
  page.locator('[data-slot="sidebar-spaces"] [data-slot="space-row"]').filter({ hasText: name });
const tabOf = (page: Page, name: string) =>
  page.getByRole("region", { name: "Tab bar" }).getByRole("tab", { name });

async function sidebarRight(page: Page) {
  const box = await page.getByRole("complementary", { name: "Sidebar" }).boundingBox();
  return Math.ceil((box?.x ?? 0) + (box?.width ?? 0)) + 2;
}

type Point = { x: number; y: number };
async function center(locator: Locator): Promise<Point> {
  const box = await locator.boundingBox();
  if (!box) throw new Error("元素不可见");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
async function padPoint(locator: Locator): Promise<Point> {
  const box = await locator.boundingBox();
  if (!box) throw new Error("元素不可见");
  return { x: box.x + 3, y: box.y + box.height / 2 };
}

interface ClickReading {
  name: string;
  frames: number;
  /** 主区逐帧：old（与点击前一致）/ new（与最终一致）/ mid（都不是）及相对松开的毫秒。 */
  timeline: string[];
  /** 主区中间帧（mid，或到过 new 之后又回 old）。 */
  intermediate: number;
  /** 主区换过去的次数（old→new 计一次；有中间帧时 >1）。 */
  changes: number;
  /** 松开到主区首个变化帧。 */
  mainMs: number | undefined;
  /** 选中态（旧选中项底色）与主区在同一帧换过去。 */
  sameFrame: boolean;
}

/** 主区与参照帧差异的像素数（隔 2 取样，任一通道差 > 24 算不同）。 */
function differs(
  image: ReturnType<typeof decodePng>,
  reference: ReturnType<typeof decodePng>,
  left: number,
  top: number,
  bottom: number,
) {
  let count = 0;
  for (let y = top; y < Math.min(bottom, image.height); y += 2)
    for (let x = left; x < image.width; x += 2) {
      const a = image.at(x, y);
      const b = reference.at(x, y);
      if (Math.abs(a[0] - b[0]) > 24 || Math.abs(a[1] - b[1]) > 24 || Math.abs(a[2] - b[2]) > 24)
        count += 1;
    }
  return count;
}

function inspect(
  name: string,
  frames: readonly SampledFrame[],
  sampler: FrameSampler,
  indicator: Point,
  left: number,
  released: number,
): ClickReading {
  const images = frames.map(({ png }) => decodePng(png));
  const first = images[0];
  const last = images.at(-1);
  if (!first || !last) throw new Error("没有采到帧");
  const mainLeft = left + sampler.offset.x;
  const top = sampler.offset.y;
  // 视口底部 30 px 不比：有头浏览器悬停链接时左下角的地址气泡会伸缩（浏览器自身的界面）。
  const bottom = top + VIEWPORT.height - 30;
  const tolerance = 40;
  const side = (image: ReturnType<typeof decodePng>) => {
    const at = (img: ReturnType<typeof decodePng>) =>
      img.at(
        Math.round(indicator.x + sampler.offset.x),
        Math.round(indicator.y + sampler.offset.y),
      );
    const [a, b] = [at(image), at(first)];
    return Math.max(...a.map((value, index) => Math.abs(value - b[index]!))) > 6 ? "new" : "old";
  };
  const states = images.map((image) => {
    const old = differs(image, first, mainLeft, top, bottom) <= tolerance;
    const now = differs(image, last, mainLeft, top, bottom) <= tolerance;
    return {
      main: old && !now ? "old" : now && !old ? "new" : old ? "old" : "mid",
      side: side(image),
    };
  });
  let reached = false;
  let intermediate = 0;
  let changes = 0;
  let previous = "old";
  for (const { main } of states) {
    if (main === "new") reached = true;
    if (main === "mid" || (reached && main === "old")) intermediate += 1;
    if (main !== previous) changes += 1;
    previous = main;
  }
  const firstMain = states.findIndex(({ main }) => main !== "old");
  const firstSide = states.findIndex(({ side: s }) => s === "new");
  return {
    name,
    frames: frames.length,
    timeline: states
      .map(
        ({ main, side: s }, index) => `${main}/${s}@${Math.round(frames[index]!.time - released)}`,
      )
      .filter((entry) => !/^(old\/old|new\/new)@/.test(entry)),
    intermediate,
    changes,
    mainMs: firstMain >= 0 ? frames[firstMain]!.time - released : undefined,
    sameFrame: firstMain >= 0 && firstMain === firstSide,
  };
}

async function clickOnce(
  page: Page,
  sampler: FrameSampler,
  name: string,
  target: Locator,
  previous: Locator,
): Promise<ClickReading> {
  const point = await center(target);
  const indicator = await padPoint(previous);
  await page.mouse.move(point.x, point.y);
  await page.waitForTimeout(250);
  const left = await sidebarRight(page);
  const frames = await sampler.sample(async () => {
    await page.mouse.down();
    await page.mouse.up();
  }, 900);
  const released = await page.evaluate(
    () => (Reflect.get(window, "__releases") as number[]).at(-1) ?? 0,
  );
  await page.mouse.move(600, 10);
  const reading = inspect(name, frames, sampler, indicator, left, released);
  // 有中间帧时留下逐帧截图备查。
  if (reading.intermediate)
    frames.forEach(({ png }, index) =>
      writeFileSync(
        join(
          evidenceDir("SIGO-299"),
          `${sampler.kind}-${name.split("（")[0]!.replaceAll(/\W+/g, "_")}-${index}.png`,
        ),
        png,
      ),
    );
  return reading;
}

async function openSigo(page: Page, bench: Bench) {
  await page.addInitScript(() => {
    const releases: number[] = [];
    Reflect.set(window, "__releases", releases);
    addEventListener(
      "pointerup",
      (event) => releases.push(performance.timeOrigin + event.timeStamp),
      true,
    );
  });
  await page.setViewportSize(VIEWPORT);
  await bench.local.signIn(page);
  await page.goto(bench.local.href);
  await spaceRow(page, "甲").click();
  await expect
    .poll(() => page.locator("canvas[data-surface-pane]").count(), { timeout: 30_000 })
    .toBeGreaterThanOrEqual(4);
}

/** 另一台 Sigo 设备：单独打开 C 的终端页并持有它（小窗口，尺寸与本机工作台不同）。 */
async function holdOnOtherDevice(page: Page, bench: Bench): Promise<Grid> {
  await bench.local.signIn(page);
  await page.goto(bench.local.href);
  // 整页打开 C 的终端页（不留工作台：工作台自己也会预定后台终端的尺寸）。
  const link = await page.getByRole("link", { name: "c" }).first().getAttribute("href");
  if (!link) throw new Error("找不到 C 的终端页地址");
  await page.goto(new URL(link, bench.local.href).href);
  // 接管计数是测试构建的埋点；生产构建里它恒为空，先报缺埋点，不在下面的轮询里超时。
  await requireScreenText(page);
  await expect.poll(async () => (await localTakes(page)).length).toBeGreaterThan(0);
  const take = (await localTakes(page)).at(-1)!;
  const grid: Grid = [take.cols, take.rows];
  await expect.poll(() => bench.state("c").grid).toEqual(grid);
  return grid;
}

async function scenario(
  page: Page,
  other: Page,
  bench: Bench,
  makeSampler: () => Promise<FrameSampler>,
) {
  // 另一台 Sigo 设备先持有 C。
  const held = await holdOnOtherDevice(other, bench);
  const heldWinches = bench.state("c").winches;

  // 1. 打开工作台（甲一在前台）；几何稳定后，后台的 A、B 按本设备布局预定尺寸，C 不动。
  await openSigo(page, bench);
  await page.waitForTimeout(SETTLE_MS);
  const presizes = await localPresizes(page);
  const sized = (address: string) => {
    const entry = presizes.findLast((item) => item.address === address);
    return entry && ([entry.cols, entry.rows] as Grid);
  };
  const gridA = sized(bench.addresses.a);
  const gridB = sized(bench.addresses.b);
  expect(gridA, "A 预定了尺寸").toBeDefined();
  expect(gridB, "B 预定了尺寸").toBeDefined();
  expect(gridA).not.toEqual(HERDR);
  await expect.poll(() => bench.state("a").grid).toEqual(gridA);
  await expect.poll(() => bench.state("b").grid).toEqual(gridB);
  expect(sized(bench.addresses.c), "他设备持有的 C 不预定").toBeUndefined();
  expect(bench.state("c").grid, "C 的 PTY 仍是持有方的尺寸").toEqual(held);
  expect(bench.state("c").winches).toBe(heldWinches);

  // 2. herdr-app 点了 B（收回尺寸）；之后 Sigo 窗口来回失焦、聚焦（不点终端）：后台终端的 PTY 尺寸都不变。
  bench.viewers.b.stdin.write("reclaim\n");
  await expect.poll(() => bench.state("b").grid).toEqual(HERDR);
  const before = {
    a: bench.state("a"),
    b: bench.state("b"),
    c: bench.state("c"),
    presizes: (await localPresizes(page)).length,
    takes: (await localTakes(page)).length,
  };
  for (let index = 0; index < 3; index += 1) {
    await other.bringToFront();
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    await page.waitForTimeout(200);
    await page.bringToFront();
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.waitForTimeout(200);
  }
  await page.waitForTimeout(SETTLE_MS);
  const windowSwitch = {
    a: bench.state("a"),
    b: bench.state("b"),
    c: bench.state("c"),
    presizes: (await localPresizes(page)).length,
  };
  expect(windowSwitch.a, "来回切窗口 A 不变").toEqual(before.a);
  expect(windowSwitch.b, "来回切窗口 B 仍是 herdr 的尺寸").toEqual(before.b);
  expect(windowSwitch.c, "来回切窗口 C 不变").toEqual(before.c);
  expect(windowSwitch.presizes).toBe(before.presizes);

  const sampler = await makeSampler();
  // 3. 首次点开已预定的甲二：主区只变一次、无中间帧、标签栏同帧；PTY 不再改（没有新的 SIGWINCH）。
  const winchesA = bench.state("a").winches;
  const tabClick = await clickOnce(
    page,
    sampler,
    "tab 甲一→甲二（已预定）",
    tabOf(page, "甲二"),
    tabOf(page, "甲一"),
  );
  await page.waitForTimeout(300);
  expect(bench.state("a").winches, "点开已预定的终端不再 SIGWINCH").toBe(winchesA);

  // 4. 兜底：点开被 herdr-app 收回尺寸的乙一（B）：保留旧画面，等重画完（≤150 ms）一次切过去。
  const spaceClick = await clickOnce(
    page,
    sampler,
    "space 甲→乙（herdr 收回过，兜底）",
    spaceRow(page, "乙"),
    spaceRow(page, "甲"),
  );
  await expect.poll(() => bench.state("b").grid).toEqual(gridB);
  // 5. 点开他设备持有的乙二（C）：获得注意，接管并重画后一次切过去。
  const heldClick = await clickOnce(
    page,
    sampler,
    "tab 乙一→乙二（他设备持有，兜底）",
    tabOf(page, "乙二"),
    tabOf(page, "乙一"),
  );
  return {
    held,
    gridA,
    gridB,
    windowSwitch: { before, after: windowSwitch },
    readings: [tabClick, spaceClick, heldClick],
  };
}

test("几何稳定后预定后台终端尺寸：他设备持有的不动，来回切窗口不改尺寸，首次点开主区只变一次（CDP 逐帧）", async ({
  page,
  browser,
}) => {
  test.skip(!hc, "需要 SIGO_TEST_HC：真实隔离 core");
  let bench: Bench | undefined;
  const otherContext = await browser.newContext({ viewport: { width: 520, height: 600 } });
  const other = await otherContext.newPage();
  try {
    bench = await startBench();
    const result = await scenario(page, other, bench, async () => cdpSampler(page));
    writeFileSync(
      join(evidenceDir("SIGO-299"), "presize-cdp.json"),
      JSON.stringify(result, null, 2),
    );
    console.log("SIGO-299 CDP", JSON.stringify(result.readings));
    for (const reading of result.readings) {
      expect(reading.intermediate, `${reading.name} 主区中间帧`).toBe(0);
      expect(reading.changes, `${reading.name} 主区变化次数`).toBe(1);
      expect(reading.sameFrame, `${reading.name} 选中态同帧`).toBe(true);
    }
  } finally {
    await otherContext.close();
    await stopBench(bench);
  }
});

test("同上（ScreenCaptureKit 录窗口对照）", async () => {
  test.skip(!hc || !windowCaptureBinary, "需要 SIGO_TEST_HC 与 SIGO_TEST_WINDOW_CAPTURE");
  const headed = await launchHeaded(GPU_ARGS);
  let bench: Bench | undefined;
  try {
    bench = await startBench();
    const context = await headed.browser.newContext({ reducedMotion: "reduce" });
    const page = await context.newPage();
    const otherContext = await headed.browser.newContext({ viewport: { width: 520, height: 600 } });
    const other = await otherContext.newPage();
    const result = await scenario(page, other, bench, () =>
      sckSampler(windowCaptureBinary!, headed.pid, page),
    );
    writeFileSync(
      join(evidenceDir("SIGO-299"), "presize-sck.json"),
      JSON.stringify(result, null, 2),
    );
    console.log("SIGO-299 SCK", JSON.stringify(result.readings));
    for (const reading of result.readings) {
      expect(reading.intermediate, `${reading.name} 主区中间帧`).toBe(0);
      expect(reading.changes, `${reading.name} 主区变化次数`).toBe(1);
      expect(reading.sameFrame, `${reading.name} 选中态同帧`).toBe(true);
    }
  } finally {
    await headed.close();
    await stopBench(bench);
  }
});
