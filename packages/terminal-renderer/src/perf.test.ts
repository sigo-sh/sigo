// 渲染器性能门禁（接缝 3，SIGO-182）：给新渲染器喂原生差分器录下的差分帧序列，在 Chromium 与 WebKit 里测
// - 大屏流式输出（240×70，每帧 3 行带色输出、整屏滚动）每帧耗时：Worker 里解码应用 + 建场景上传提交，
//   到 GPU 做完这一帧为止（`gpuMs`）；同一份帧在同一次运行里也喂给现有渲染器（屏幕镜像 + CanvasRenderer，
//   主线程帧夹测）作对照，验收要求新渲染器更快；
//   1x 与 2x DPR 各测一遍（SIGO-184：字形由 Rust 字体栈光栅，2x 下图集与像素量都是四倍）；
// - 回显延迟（80×24，每次一格的增量帧）：从主线程转交差分帧到这一帧 GPU 做完。
// 换算成本机标尺倍数后与 perf/<浏览器>-<平台>.json 比，方法同 SIGO-154：2.5 倍阈值、1ms 余量、超阈值重测一次。
// 更新基线（仓库根目录）：SIGO_PERF_UPDATE=1 pnpm exec vitest run --project terminal-renderer packages/terminal-renderer/src/perf.test.ts
import { afterEach, beforeAll, describe, expect, inject, test } from "vitest";
import { commands, page, server } from "vitest/browser";
import { z } from "zod";

import { mountPane, prerequisites, record } from "./testing/panes.ts";
import type { Pane } from "./testing/panes.ts";
import { calibrate, distribution, frame, outputLine, probeFrame } from "./testing/perf.ts";
import type { Distribution } from "./testing/perf.ts";

const LARGE = { cols: 240, rows: 70 } as const;
const SMALL = { cols: 80, rows: 24 } as const;
const STREAM_FRAMES = 120;
const ECHO_SAMPLES = 60;
const HIDE_CURSOR = "\x1b[2J\x1b[H\x1b[?25l";

let skip: string | undefined;
let streamBatches: ArrayBuffer[][] = [];
let echoBatches: ArrayBuffer[][] = [];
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

async function mount(gpu: boolean, size: { cols: number; rows: number }) {
  const pane = await mountPane({ gpu, ...size });
  panes.push(pane);
  return pane;
}

function release(pane: Pane) {
  pane.cleanup();
  panes.splice(panes.indexOf(pane), 1);
}

/** 新渲染器：每批帧推过去，等这一帧画完，取 Worker 报的耗时。 */
async function streamGpu(batches: readonly ArrayBuffer[][]) {
  const pane = await mount(true, LARGE);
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

/** 现有渲染器（镜像 + CanvasRenderer，主线程）：同一份帧，帧夹测每帧渲染开销。 */
async function streamCanvas(batches: readonly ArrayBuffer[][]) {
  const pane = await mount(false, LARGE);
  const [first = [], ...rest] = batches;
  for (const bytes of first) pane.push(bytes);
  await pane.settle();
  const render: number[] = [];
  for (const batch of rest) {
    render.push(
      await probeFrame(() => {
        for (const bytes of batch) pane.push(bytes);
      }),
    );
  }
  const cellSize = pane.view.cellSize;
  release(pane);
  return { render: distribution(render), cellSize };
}

/** 回显延迟：主线程转交一格的增量帧 → 新渲染器这一帧 GPU 做完。 */
async function echoGpu(batches: readonly ArrayBuffer[][]) {
  const pane = await mount(true, SMALL);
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
  /** 现有渲染器吃同一份帧的每帧渲染开销（对照，1x / 2x）。 */
  readonly canvasStreamingLarge: { render: Distribution };
  readonly canvasStreamingLarge2x: { render: Distribution };
  /** 新渲染器 80×24 回显：转交差分帧到 GPU 做完。 */
  readonly gpuEcho: { latency: Distribution };
}

async function measure(): Promise<Report> {
  const canvas = await atDpr(1, () => streamCanvas(streamBatches));
  const before = calibrate(canvas.cellSize);
  const gpu = await atDpr(1, () => streamGpu(streamBatches));
  const canvas2x = await atDpr(2, () => streamCanvas(streamBatches));
  const gpu2x = await atDpr(2, () => streamGpu(streamBatches));
  const echo = await atDpr(1, () => echoGpu(echoBatches));
  const unitMs = Math.round(((before + calibrate(canvas.cellSize)) / 2) * 1000) / 1000;
  return {
    browser: server.browser,
    platform: server.platform,
    unitMs,
    gpuStreamingLarge: gpu,
    gpuStreamingLarge2x: gpu2x,
    canvasStreamingLarge: { render: canvas.render },
    canvasStreamingLarge2x: { render: canvas2x.render },
    gpuEcho: echo,
  };
}

const GATED: Record<string, (report: Baseline) => number> = {
  "新渲染器大屏流式每帧总耗时（均值）": (report) => report.gpuStreamingLarge.frame.mean,
  "新渲染器大屏流式每帧 Worker CPU（均值）": (report) => report.gpuStreamingLarge.cpu.mean,
  "新渲染器大屏流式每帧总耗时（2x DPR，均值）": (report) => report.gpuStreamingLarge2x.frame.mean,
  "新渲染器大屏流式每帧 Worker CPU（2x DPR，均值）": (report) =>
    report.gpuStreamingLarge2x.cpu.mean,
  "新渲染器回显延迟（均值）": (report) => report.gpuEcho.latency.mean,
};
const RELATIVE_LIMIT = 2.5;
const ABSOLUTE_SLACK_MS = 1;

const mean = z.object({ mean: z.number().nonnegative() });
const baselineSchema = z.object({
  unitMs: z.number().positive(),
  gpuStreamingLarge: z.object({ frame: mean, cpu: mean }),
  gpuStreamingLarge2x: z.object({ frame: mean, cpu: mean }),
  gpuEcho: z.object({ latency: mean }),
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
  test("新渲染器大屏每帧快于现有渲染器，回退不超过阈值", { timeout: 240_000 }, async (context) => {
    if (skip) return context.skip(skip);
    const report = await measure();
    console.log(`[perf] ${JSON.stringify(report)}`);
    expect(
      report.gpuStreamingLarge.frame.mean,
      "240×70 流式输出：新渲染器每帧总耗时应低于现有渲染器吃同一份帧的每帧渲染开销",
    ).toBeLessThan(report.canvasStreamingLarge.render.mean);
    expect(report.gpuStreamingLarge2x.frame.mean, "2x DPR 下同样应低于现有渲染器").toBeLessThan(
      report.canvasStreamingLarge2x.render.mean,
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
