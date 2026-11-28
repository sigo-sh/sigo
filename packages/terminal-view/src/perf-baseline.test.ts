// 性能基线门禁（SIGO-154）：接缝 A 上测按键回显、组合更新、流式输出、大量输出四组指标，
// 换算成「本机标尺」的倍数后与 perf/<浏览器>-<平台>.json 比较，回退超过阈值就失败。
// 更新基线（在仓库根目录）：SIGO_PERF_UPDATE=1 pnpm exec vitest run --project terminal-view packages/terminal-view/src/perf-baseline.test.ts
import { afterEach, describe, expect, inject, test } from "vitest";
import { commands, server } from "vitest/browser";
import { z } from "zod";

import { cellHasColor, mountForTest, TEST_THEME } from "./testing/fixture.ts";
import type { Mounted } from "./testing/fixture.ts";
import { cancel, compose, dispatchKey, resetSyntheticIme } from "./testing/ime.ts";
import { calibrate, distribution, frame, outputLine, probeFrame } from "./testing/perf.ts";
import type { Distribution } from "./testing/perf.ts";

declare module "vitest" {
  export interface ProvidedContext {
    /** SIGO_PERF_UPDATE=1：改写基线而不比较（见 vitest.config.ts）。 */
    perfUpdate: boolean;
  }
}

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.cleanup();
  mounted = undefined;
  resetSyntheticIme();
});

/** 隐藏光标并清屏：光标块不干扰「格子里有没有字形」的像素判断。 */
const HIDE_CURSOR = "\x1b[2J\x1b[H\x1b[?25l \b";

async function mountForSize(cols: number, rows: number) {
  mounted = await mountForTest({ cols, rows, scrollback: 10_000 });
  mounted.view.write(HIDE_CURSOR);
  await frame();
  return mounted;
}

/** 按键回显：keydown → 视图发出编码字节 → 原样写回（模拟 PTY 回显）→ 下一帧画出。 */
async function measureKeyEcho(m: Mounted, count: number) {
  m.view.focus();
  const echo = m.view.on("input", (input) => m.view.write(input.data));
  const render: number[] = [];
  const latency: number[] = [];
  let missed = 0;
  for (let col = 0; col < count; col += 1) {
    const probe = await probeFrame(
      () => {
        dispatchKey("a", 65, false);
      },
      () => cellHasColor(m.host, m.view, col, 0, TEST_THEME.foreground),
    );
    if (!probe.observed) missed += 1;
    render.push(probe.renderMs);
    latency.push(probe.latencyMs);
  }
  echo();
  return { render: distribution(render), latency: distribution(latency), missed };
}

/**
 * 组合更新：逐字母加长拼音，测从组合事件到达输入框到画出那一帧的延迟。
 * 从事件到达计时（捕获阶段监听），不含 CDP 往返；包含等下一次垂直同步的时间，理论上 0–16.7ms。
 */
async function measureComposition(m: Mounted, rounds: number) {
  m.view.focus();
  const latency: number[] = [];
  let arrived = 0;
  const onUpdate = () => {
    arrived = performance.now();
  };
  document.addEventListener("compositionupdate", onUpdate, true);
  const pinyin = "zhongwenshuru";
  for (let round = 0; round < rounds; round += 1) {
    for (let length = 1; length <= 6; length += 1) {
      const text = pinyin.slice(round % 6, (round % 6) + length);
      const probe = await probeFrame(
        () => compose(text),
        () => performance.now(),
      );
      latency.push(probe.observed - arrived);
    }
    await cancel();
    await frame();
  }
  document.removeEventListener("compositionupdate", onUpdate, true);
  return { latency: distribution(latency) };
}

/** 流式输出：每帧写入几行带颜色的中英混排输出（模拟 agent 持续输出），测每帧渲染开销与帧间隔。 */
async function measureStreaming(m: Mounted, frames: number, linesPerFrame: number) {
  const render: number[] = [];
  const intervals: number[] = [];
  let previous = await frame();
  let seed = 0;
  for (let index = 0; index < frames; index += 1) {
    const probe = await probeFrame(
      () => {
        let chunk = "";
        for (let line = 0; line < linesPerFrame; line += 1) chunk += outputLine((seed += 1));
        m.view.write(chunk);
      },
      () => performance.now(),
    );
    render.push(probe.renderMs);
    intervals.push(probe.observed - previous);
    previous = probe.observed;
  }
  return { render: distribution(render), interval: distribution(intervals) };
}

function bytesOf(lines: number, seed: number): Uint8Array {
  let text = "";
  for (let line = 0; line < lines; line += 1) text += outputLine(seed + line);
  return new TextEncoder().encode(text);
}

/**
 * 大量输出：
 * - 解析吞吐：不经帧，同步写入约 2MB（每块 16KB），MB/s。
 * - 洪泛：每帧写入 64KB 再渲染，最长帧 = 本帧写入耗时 + 渲染开销。
 */
async function measureFlood(m: Mounted) {
  const chunk = bytesOf(160, 0);
  const chunks = Math.ceil((2 * 1024 * 1024) / chunk.byteLength);
  const begin = performance.now();
  for (let index = 0; index < chunks; index += 1) m.view.write(chunk);
  const parseMs = performance.now() - begin;
  const throughput = (chunks * chunk.byteLength) / 1024 / 1024 / (parseMs / 1000);
  await frame();

  const big = bytesOf(640, 7);
  const frameTotal: number[] = [];
  for (let index = 0; index < 40; index += 1) {
    let writeMs = 0;
    const probe = await probeFrame(
      () => {
        const start = performance.now();
        m.view.write(big);
        writeMs = performance.now() - start;
      },
      () => undefined,
    );
    frameTotal.push(writeMs + probe.renderMs);
  }
  return {
    throughputMBps: Math.round(throughput * 10) / 10,
    chunkKB: Math.round(big.byteLength / 1024),
    frame: distribution(frameTotal),
  };
}

/** 回看历史中滚动：视口离开底部时渲染器每帧整屏重画，是最重的常规路径。 */
async function measureScrollback(m: Mounted, frames: number) {
  const render: number[] = [];
  for (let index = 0; index < frames; index += 1) {
    const probe = await probeFrame(
      () => m.view.scrollTo(100 + (index % 2)),
      () => undefined,
    );
    render.push(probe.renderMs);
  }
  return { render: distribution(render) };
}

interface Report {
  readonly browser: string;
  readonly platform: string;
  /** 本机标尺：80×24 整屏原生 canvas 绘制的中位耗时（毫秒）。 */
  readonly unitMs: number;
  readonly keyEcho: { render: Distribution; latency: Distribution; missed: number };
  readonly composition: { latency: Distribution };
  readonly streaming: { render: Distribution; interval: Distribution };
  /** 240×70（大屏工作台单窗格量级）流式输出，看格子数放大后渲染开销是否逼近帧预算。 */
  readonly streamingLarge: { render: Distribution; interval: Distribution };
  readonly flood: { throughputMBps: number; chunkKB: number; frame: Distribution };
  readonly scrollback: { render: Distribution };
}

/**
 * 门禁指标：全部是「越小越好」的毫秒值，比较前除以本机标尺。
 * 用均值不用分位数：WebKit 的 performance.now 只有 1ms 精度，单个样本是量化后的整数，
 * 几十个样本的均值才稳定；分位数和最大值只进报告，不进门禁（单帧抖动受系统调度影响太大）。
 * 吞吐换成「每 MB 耗时」，同样越小越好。
 */
const GATED: Record<string, (report: Baseline) => number> = {
  "按键回显渲染（均值）": (report) => report.keyEcho.render.mean,
  "流式输出每帧渲染（均值）": (report) => report.streaming.render.mean,
  "大屏流式输出每帧渲染（均值）": (report) => report.streamingLarge.render.mean,
  "洪泛每帧写入+渲染（均值）": (report) => report.flood.frame.mean,
  "回看滚动每帧渲染（均值）": (report) => report.scrollback.render.mean,
  "解析每 MB 耗时": (report) => 1000 / report.flood.throughputMBps,
};

/**
 * 相对阈值：标尺归一化后超过基线的 2.5 倍算回退。本地与模拟 x86 Linux 上同一代码多次运行，
 * 归一化值最大相差约 2.1 倍（WebKit 回看滚动，见 docs/research/terminal-view-performance.md），
 * 2 倍会误报；真实回退（例如每帧整屏重画）是 4–8 倍。
 */
const RELATIVE_LIMIT = 2.5;
/** 绝对余量：超出部分不到 1ms 不算回退，吸收亚毫秒指标的计时量化（WebKit 精度 1ms）。 */
const ABSOLUTE_SLACK_MS = 1;

const mean = z.object({ mean: z.number().positive() });
/** 基线文件只校验门禁用到的字段，其余字段（分位数、延迟）留作报告。 */
const baselineSchema = z.object({
  unitMs: z.number().positive(),
  keyEcho: z.object({ render: z.object({ mean: z.number().nonnegative() }) }),
  streaming: z.object({ render: mean }),
  streamingLarge: z.object({ render: mean }),
  flood: z.object({ throughputMBps: z.number().positive(), frame: mean }),
  scrollback: z.object({ render: mean }),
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

/** 列出超过阈值的指标（指标名 → 说明）；空表示通过。 */
function regressions(current: Report, baseline: Baseline): Map<string, string> {
  const failures = new Map<string, string>();
  for (const [name, pick] of Object.entries(GATED)) {
    // 把基线的归一化值换算回本机毫秒：基线值 / 基线标尺 × 本机标尺。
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

async function measure(): Promise<Report> {
  const m = await mountForSize(80, 24);
  const unitBefore = calibrate(m);
  const keyEcho = await measureKeyEcho(m, 60);
  const composition = await measureComposition(m, 5);
  const streaming = await measureStreaming(m, 120, 3);
  const flood = await measureFlood(m);
  const scrollback = await measureScrollback(m, 60);
  // 标尺在测量前后各量一次取平均：CI 机器负载在几秒内会变，单次标尺跟不上。
  const unitMs = Math.round(((unitBefore + calibrate(m)) / 2) * 1000) / 1000;
  m.cleanup();
  mounted = undefined;
  const large = await mountForSize(240, 70);
  const streamingLarge = await measureStreaming(large, 120, 3);
  large.cleanup();
  mounted = undefined;
  return {
    browser: server.browser,
    platform: server.platform,
    unitMs,
    keyEcho,
    composition,
    streaming,
    streamingLarge,
    flood,
    scrollback,
  };
}

describe("性能基线", () => {
  test("回退不超过阈值，按键回显都在下一帧画出", { timeout: 180_000 }, async () => {
    const report = await measure();
    console.log(`[perf] ${JSON.stringify(report)}`);
    expect(report.keyEcho.missed, "有按键回显没有在下一帧画出").toBe(0);

    if (inject("perfUpdate")) {
      await commands.writeFile(baselinePath(), `${JSON.stringify(report, null, 2)}\n`);
      return;
    }
    const baseline = await readBaseline();
    expect(
      baseline,
      `缺少基线 ${baselinePath()}：在该平台上用 SIGO_PERF_UPDATE=1 运行本测试生成`,
    ).toBeDefined();
    if (!baseline) return;
    const first = regressions(report, baseline);
    if (first.size === 0) return;
    // 超阈值时重测一次，两次都超才算回退：单次运行可能撞上 CI 机器的瞬时抢占。
    const retry = await measure();
    console.log(`[perf] 重测 ${JSON.stringify(retry)}`);
    const second = regressions(retry, baseline);
    expect([...second].filter(([name]) => first.has(name)).map(([, message]) => message)).toEqual(
      [],
    );
  });
});
