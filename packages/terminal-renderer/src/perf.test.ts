// 渲染器性能门禁（接缝 3，SIGO-182）：给新渲染器喂原生差分器录下的差分帧序列，在 Chromium 与 WebKit 里测
// - 大屏流式输出（240×70，每帧 3 行带色输出、整屏滚动）每帧耗时：Worker 里解码应用 + 建场景上传提交，
//   到 GPU 做完这一帧为止（`gpuMs`）；SIGO-187 删掉旧渲染器后不再有「快于现有渲染器」的对照；
//   1x 与 2x DPR 各测一遍（SIGO-184：字形由 Rust 字体栈光栅，2x 下图集与像素量都是四倍）；
// - 回显延迟（80×24，每次一格的增量帧）：从主线程转交差分帧到这一帧 GPU 做完；
// - P2 退出标准（SIGO-187）：4K 单窗格（2x DPR、3840×2160 设备像素铺满）每帧总耗时要在 120Hz 一帧（8.33ms）内；
//   四个大窗格（4K 屏四等分，各 1920×1080 设备像素）挂在同一个设备上同时刷屏，每批四个窗格一起画完要在
//   60Hz 一帧（16.7ms）内。4K 单窗格进基线比较；四窗格一批要等四块画布的 GPU 完成，和 check 里其他浏览器测试
//   抢 GPU 时波动到数倍（WebKit 实测 2.5ms → 10ms），只报告不比较。P2 是否达标另打报告（绝对值随机器变，不硬断言）。
// - 回看平滑滚动（SIGO-192）：240×70、带几百行历史，像素滚轮每次滚 0.37 行（多数帧停在两行之间、隔几帧跨一行），
//   每帧从视图推图层到 GPU 做完的耗时与 Worker CPU；只改亚行平移的帧不重建格子。
// 换算成本机标尺倍数后与 perf/<浏览器>-<平台>.json 比，方法同 SIGO-154：2.5 倍阈值、1ms 余量、超阈值重测一次。
// 更新基线（仓库根目录）：SIGO_PERF_UPDATE=1 pnpm exec vitest run --project terminal-renderer packages/terminal-renderer/src/perf.test.ts
import { afterEach, beforeAll, describe, expect, inject, test } from "vitest";
import { commands, page, server } from "vitest/browser";
import { z } from "zod";

import { mountPane, nextFrames, prerequisites, record, testHost } from "./testing/panes.ts";
import type { Pane } from "./testing/panes.ts";
import { calibrate, distribution, frame, outputLine } from "./testing/perf.ts";
import type { Distribution } from "./testing/perf.ts";

const LARGE = { cols: 240, rows: 70 } as const;
const SMALL = { cols: 80, rows: 24 } as const;
const STREAM_FRAMES = 120;
const ECHO_SAMPLES = 60;
const HIDE_CURSOR = "\x1b[2J\x1b[H\x1b[?25l";

let skip: string | undefined;
let streamBatches: ArrayBuffer[][] = [];
let echoBatches: ArrayBuffer[][] = [];
/** 4K 单窗格与四分之一 4K 窗格的网格（按测试字体量出的格子算）与各自录的流式输出。 */
let fullGrid = { cols: 0, rows: 0 };
let quarterGrid = { cols: 0, rows: 0 };
let fullBatches: ArrayBuffer[][] = [];
let quarterBatches: ArrayBuffer[][] = [];
/** 4K 屏的 CSS 像素（2x DPR 下 3840×2160 设备像素）。 */
const SCREEN_4K = { width: 1920, height: 1080 } as const;
const FRAME_120HZ_MS = 1000 / 120;
/** 测试字体 16px 的格子（本机标尺按它画 80×24）。 */
let probeCell = { width: 10, height: 20 };
const FRAME_60HZ_MS = 1000 / 60;
const panes: Pane[] = [];

beforeAll(async () => {
  await page.viewport(2600, 1400);
  skip = await prerequisites();
  if (skip) return;
  const stream = [HIDE_CURSOR];
  let seed = 0;
  for (let index = 0; index < STREAM_FRAMES; index += 1) {
    let chunk = "";
    for (let line = 0; line < 3; line += 1) chunk += outputLine((seed += 1));
    stream.push(chunk);
  }
  const recordedStream = await record(stream, LARGE.cols, LARGE.rows);
  const echo = ["\x1b[2J\x1b[H$ ", ...Array.from({ length: ECHO_SAMPLES }, () => "a")];
  const recordedEcho = await record(echo, SMALL.cols, SMALL.rows);
  if (typeof recordedStream === "string") throw new Error(recordedStream);
  if (typeof recordedEcho === "string") throw new Error(recordedEcho);
  streamBatches = recordedStream;
  echoBatches = recordedEcho;
  // 网格按视图量出的格子铺满屏幕（与工作台按视口算行列同一口径）。
  const probe = await mountPane({ ...SMALL, host: testHost() });
  const cell = probe.view.cellSize;
  probeCell = cell;
  probe.cleanup();
  fullGrid = {
    cols: Math.floor(SCREEN_4K.width / cell.width),
    rows: Math.floor(SCREEN_4K.height / cell.height),
  };
  quarterGrid = {
    cols: Math.floor(SCREEN_4K.width / 2 / cell.width),
    rows: Math.floor(SCREEN_4K.height / 2 / cell.height),
  };
  const recordedFull = await record(stream, fullGrid.cols, fullGrid.rows);
  const recordedQuarter = await record(stream, quarterGrid.cols, quarterGrid.rows);
  if (typeof recordedFull === "string") throw new Error(recordedFull);
  if (typeof recordedQuarter === "string") throw new Error(recordedQuarter);
  fullBatches = recordedFull;
  quarterBatches = recordedQuarter;
});

afterEach(() => {
  for (const pane of panes.splice(0)) pane.cleanup();
});

/**
 * 在给定 DPR 下跑：视图与两个渲染器都在挂载时读 `window.devicePixelRatio`，测试里改写它就能在 1x 屏上测 2x
 * 的像素量（画布、图集、光栅都按 2x）。跑完恢复。
 */
async function atDpr<T>(dpr: number, run: () => Promise<T>): Promise<T> {
  const own = Object.getOwnPropertyDescriptor(window, "devicePixelRatio");
  Object.defineProperty(window, "devicePixelRatio", { configurable: true, get: () => dpr });
  try {
    return await run();
  } finally {
    if (own) Object.defineProperty(window, "devicePixelRatio", own);
    else Reflect.deleteProperty(window, "devicePixelRatio");
  }
}

interface Size {
  readonly cols: number;
  readonly rows: number;
}

async function mount(size: Size) {
  const pane = await mountPane({ ...size, host: testHost() });
  panes.push(pane);
  return pane;
}

function release(pane: Pane) {
  pane.cleanup();
  panes.splice(panes.indexOf(pane), 1);
}

/** 新渲染器：每批帧推过去，等这一帧画完，取 Worker 报的耗时。 */
async function streamGpu(batches: readonly ArrayBuffer[][], size: Size = LARGE) {
  const pane = await mount(size);
  const [first = [], ...rest] = batches;
  for (const bytes of first) pane.push(bytes);
  await pane.settle();
  const total: number[] = [];
  const cpu: number[] = [];
  for (const batch of rest) {
    for (const bytes of batch) pane.push(bytes);
    const event = await pane.settle();
    if (!event) throw new Error("新渲染器没有报耗时");
    total.push(event.gpuMs);
    cpu.push(event.applyMs + event.renderMs);
  }
  release(pane);
  return { frame: distribution(total), cpu: distribution(cpu) };
}

/**
 * 四个窗格挂在同一个设备上同时刷屏：每批给四个窗格各推一份帧，等四个都画完（同一绘制批次、同一次 GPU 完成），
 * 取这一批从转交到 GPU 做完的总耗时，以及 Worker 报的绘制批次耗时（四个窗格里最长的一个）。
 */
async function streamFour(batches: readonly ArrayBuffer[][], size: Size) {
  const four = await Promise.all([0, 1, 2, 3].map(() => mount(size)));
  const [first = [], ...rest] = batches;
  for (const pane of four) for (const bytes of first) pane.push(bytes.slice(0));
  await Promise.all(four.map((pane) => pane.settle()));
  const batch: number[] = [];
  const worker: number[] = [];
  for (const frames of rest) {
    await frame();
    const begin = performance.now();
    for (const pane of four) for (const bytes of frames) pane.push(bytes.slice(0));
    const events = await Promise.all(four.map((pane) => pane.settle()));
    batch.push(performance.now() - begin);
    worker.push(Math.max(...events.map((event) => event?.gpuMs ?? Number.NaN)));
  }
  for (const pane of four) release(pane);
  return { batch: distribution(batch), worker: distribution(worker) };
}

/** 每次滚轮滚的行数（不整除：多数帧停在两行之间，隔两三帧跨过一行）。 */
const SCROLL_STEP_ROWS = 0.37;
const SCROLL_FRAMES = 120;

/** 回看平滑滚动（SIGO-192）：喂完整段输出（几百行历史）后逐帧向上滚，取每帧 Worker 报的耗时。 */
async function scrollGpu(batches: readonly ArrayBuffer[][], size: Size = LARGE) {
  const pane = await mount(size);
  for (const batch of batches) for (const bytes of batch) pane.push(bytes);
  await pane.settle();
  const canvas = pane.host.querySelector("canvas");
  if (!canvas) throw new Error("视图里没有画布");
  const step = pane.view.cellSize.height * SCROLL_STEP_ROWS;
  const total: number[] = [];
  const cpu: number[] = [];
  for (let index = 0; index < SCROLL_FRAMES; index += 1) {
    canvas.dispatchEvent(
      new WheelEvent("wheel", { deltaY: -step, deltaMode: 0, bubbles: true, cancelable: true }),
    );
    // 视图在下一个显示帧把图层推给 Worker：等它推出去再等这一帧画完。
    await nextFrames(1);
    const event = await pane.settle();
    if (!event) throw new Error("新渲染器没有报耗时");
    total.push(event.gpuMs);
    cpu.push(event.applyMs + event.renderMs);
  }
  if (pane.view.getScroll().offset < 30) throw new Error("历史不够长，滚动没走起来");
  release(pane);
  return { frame: distribution(total), cpu: distribution(cpu) };
}

/** 回显延迟：主线程转交一格的增量帧 → 新渲染器这一帧 GPU 做完。 */
async function echoGpu(batches: readonly ArrayBuffer[][]) {
  const pane = await mount(SMALL);
  const [first = [], ...rest] = batches;
  for (const bytes of first) pane.push(bytes);
  await pane.settle();
  const latency: number[] = [];
  for (const batch of rest) {
    await frame();
    const begin = performance.now();
    for (const bytes of batch) pane.push(bytes);
    await pane.settle();
    latency.push(performance.now() - begin);
  }
  release(pane);
  return { latency: distribution(latency) };
}

interface Report {
  readonly browser: string;
  readonly platform: string;
  readonly unitMs: number;
  /** 新渲染器 240×70 流式输出（1x DPR）：每帧总耗时（到 GPU 做完）与 Worker CPU 耗时。 */
  readonly gpuStreamingLarge: { frame: Distribution; cpu: Distribution };
  /** 同上，2x DPR。 */
  readonly gpuStreamingLarge2x: { frame: Distribution; cpu: Distribution };
  /** 新渲染器 80×24 回显：转交差分帧到 GPU 做完。 */
  readonly gpuEcho: { latency: Distribution };
  /** P2：4K 单窗格（2x DPR）流式输出每帧总耗时与 Worker CPU。 */
  readonly gpuStreaming4k: { frame: Distribution; cpu: Distribution };
  /**
   * P2：四个四分之一 4K 窗格（2x DPR）同一设备同时刷屏。`worker`：一个绘制批次画完四个窗格到 GPU 做完的耗时
   * （判 60fps 用）；`batch`：主线程转交到四个都画完，含等 Worker 的垂直同步，只作参考。
   */
  readonly gpuStreamingFour: { batch: Distribution; worker: Distribution };
  /** 240×70 回看平滑滚动（1x DPR，SIGO-192）：每帧总耗时（到 GPU 做完）与 Worker CPU。 */
  readonly gpuScrollback: { frame: Distribution; cpu: Distribution };
  readonly grids: { full: Size; quarter: Size };
}

/** 本机标尺在 1x DPR 下量（与 SIGO-182 基线同口径）。 */
function atDpr1<T>(run: () => T): T {
  const own = Object.getOwnPropertyDescriptor(window, "devicePixelRatio");
  Object.defineProperty(window, "devicePixelRatio", { configurable: true, get: () => 1 });
  try {
    return run();
  } finally {
    if (own) Object.defineProperty(window, "devicePixelRatio", own);
    else Reflect.deleteProperty(window, "devicePixelRatio");
  }
}

async function measure(): Promise<Report> {
  const before = atDpr1(() => calibrate(probeCell));
  const gpu = await atDpr(1, () => streamGpu(streamBatches));
  const gpu2x = await atDpr(2, () => streamGpu(streamBatches));
  const echo = await atDpr(1, () => echoGpu(echoBatches));
  const full = await atDpr(2, () => streamGpu(fullBatches, fullGrid));
  const four = await atDpr(2, () => streamFour(quarterBatches, quarterGrid));
  const scrollback = await atDpr(1, () => scrollGpu(streamBatches));
  const unitMs = Math.round(((before + atDpr1(() => calibrate(probeCell))) / 2) * 1000) / 1000;
  return {
    browser: server.browser,
    platform: server.platform,
    unitMs,
    gpuStreamingLarge: gpu,
    gpuStreamingLarge2x: gpu2x,
    gpuEcho: echo,
    gpuStreaming4k: full,
    gpuStreamingFour: four,
    gpuScrollback: scrollback,
    grids: { full: fullGrid, quarter: quarterGrid },
  };
}

/** P2 退出标准的判定（报告用）：p95 在一帧内即不掉帧。 */
function p2Verdict(report: Report) {
  const verdict = (name: string, value: number, limit: number) =>
    `${name} p95 ${value.toFixed(2)}ms（一帧 ${limit.toFixed(2)}ms）${value <= limit ? "达标" : "未达标"}`;
  return [
    verdict("240×70 单窗格 120Hz", report.gpuStreamingLarge.frame.p95, FRAME_120HZ_MS),
    verdict("240×70 单窗格 2x 120Hz", report.gpuStreamingLarge2x.frame.p95, FRAME_120HZ_MS),
    verdict(
      `4K 单窗格 ${report.grids.full.cols}×${report.grids.full.rows} 120Hz`,
      report.gpuStreaming4k.frame.p95,
      FRAME_120HZ_MS,
    ),
    // 一批四个窗格的绘制成本（Worker 从开始画到 GPU 做完）；主线程口径的 batch 含等垂直同步，只作参考。
    verdict(
      `四窗格 4×${report.grids.quarter.cols}×${report.grids.quarter.rows} 60Hz`,
      report.gpuStreamingFour.worker.p95,
      FRAME_60HZ_MS,
    ),
  ];
}

const GATED: Record<string, (report: Baseline) => number> = {
  "新渲染器大屏流式每帧总耗时（均值）": (report) => report.gpuStreamingLarge.frame.mean,
  "新渲染器大屏流式每帧 Worker CPU（均值）": (report) => report.gpuStreamingLarge.cpu.mean,
  "新渲染器大屏流式每帧总耗时（2x DPR，均值）": (report) => report.gpuStreamingLarge2x.frame.mean,
  "新渲染器大屏流式每帧 Worker CPU（2x DPR，均值）": (report) =>
    report.gpuStreamingLarge2x.cpu.mean,
  "新渲染器回显延迟（均值）": (report) => report.gpuEcho.latency.mean,
  "新渲染器 4K 单窗格每帧总耗时（均值）": (report) => report.gpuStreaming4k.frame.mean,
  "新渲染器回看平滑滚动每帧总耗时（均值）": (report) => report.gpuScrollback.frame.mean,
  "新渲染器回看平滑滚动每帧 Worker CPU（均值）": (report) => report.gpuScrollback.cpu.mean,
};
const RELATIVE_LIMIT = 2.5;
const ABSOLUTE_SLACK_MS = 1;

const mean = z.object({ mean: z.number().nonnegative() });
const baselineSchema = z.object({
  unitMs: z.number().positive(),
  gpuStreamingLarge: z.object({ frame: mean, cpu: mean }),
  gpuStreamingLarge2x: z.object({ frame: mean, cpu: mean }),
  gpuEcho: z.object({ latency: mean }),
  gpuStreaming4k: z.object({ frame: mean, cpu: mean }),
  gpuScrollback: z.object({ frame: mean, cpu: mean }),
});
type Baseline = z.infer<typeof baselineSchema>;

const baselinePath = () => `perf/${server.browser}-${server.platform}.json`;

async function readBaseline(): Promise<Baseline | undefined> {
  let text: string;
  try {
    text = await commands.readFile(baselinePath());
  } catch {
    return undefined;
  }
  return baselineSchema.parse(JSON.parse(text));
}

function regressions(current: Report, baseline: Baseline): Map<string, string> {
  const failures = new Map<string, string>();
  for (const [name, pick] of Object.entries(GATED)) {
    const expected = (pick(baseline) / baseline.unitMs) * current.unitMs;
    const actual = pick(current);
    const ratio = actual / expected;
    if (ratio > RELATIVE_LIMIT && actual - expected > ABSOLUTE_SLACK_MS) {
      failures.set(
        name,
        `${name}：${actual.toFixed(2)}ms，按基线折算应约 ${expected.toFixed(2)}ms（${ratio.toFixed(2)} 倍，阈值 ${RELATIVE_LIMIT} 倍）`,
      );
    }
  }
  return failures;
}

describe("渲染器性能基线", () => {
  test("渲染器每帧耗时回退不超过阈值，报告 P2 实测", { timeout: 480_000 }, async (context) => {
    if (skip) return context.skip(skip);
    const report = await measure();
    console.log(`[perf] ${JSON.stringify(report)}`);
    console.log(`[perf] P2 ${server.browser}：${p2Verdict(report).join("；")}`);
    // 设了 SIGO_EVIDENCE_DIR 就把整份报告与 P2 判定落盘（证据用）。
    const evidence = inject("evidenceDir");
    if (evidence)
      await commands.writeFile(
        `${evidence}/perf-${server.browser}-${server.platform}.json`,
        `${JSON.stringify({ ...report, p2: p2Verdict(report) }, null, 2)}\n`,
      );

    if (inject("perfUpdate")) {
      await commands.writeFile(baselinePath(), `${JSON.stringify(report, null, 2)}\n`);
      return;
    }
    const baseline = await readBaseline();
    if (!baseline) {
      // 新平台第一次跑：没有基线就只报告不比较（CI 的 Linux 基线要在该平台上生成，见证据「偏差」）。
      console.warn(`[perf] 缺少基线 ${baselinePath()}：用 SIGO_PERF_UPDATE=1 在该平台上生成`);
      return;
    }
    const first = regressions(report, baseline);
    if (first.size === 0) return;
    const retry = await measure();
    console.log(`[perf] 重测 ${JSON.stringify(retry)}`);
    const second = regressions(retry, baseline);
    expect([...second].filter(([name]) => first.has(name)).map(([, message]) => message)).toEqual(
      [],
    );
  });
});
