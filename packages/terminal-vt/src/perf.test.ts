import { describe, expect, it } from "vitest";

import { floodStream } from "../test/streams.ts";
import { loadVtModule, vtWasmPath } from "./node.ts";
import { ScreenWriter } from "./screen.ts";
import { createVtRuntime, RECENT_SCROLLBACK_LINES } from "./vt.ts";

// 性能门槛（ADR-0028）：与终端 Host 的 differ-perf.test.ts 同一段流——240×70、两遍共 322 批、约 1 MB。
// - 解析吞吐：只算写入 wasm 的耗时。
// - 每批读屏：读屏（wasm 内按行打包脏行）+ 拷进屏幕 SAB，即渲染端每批能看到新画面前解析 worker 做的事。
// 门槛按本机标尺折算（同 differ-perf 的标尺写法），CI 机器慢几倍也不误报；原型实测见
// docs/research/terminal-presentation-p0.md（Node 里解析约 90 MB/s，整行读原始格子每批 p50 0.043 ms）。
const available = vtWasmPath() !== undefined || process.env.CI !== undefined;

const COLS = 240;
const ROWS = 70;
const PASSES = 2;
/**
 * 按标尺折算的门槛（标尺 1 ms 的机器上：解析不低于 40 MB/s，每批读屏 p95 不超过 0.4 ms）。本机标尺约 2.6 ms
 * 时实测解析约 87 MB/s、读屏 p95 约 0.19 ms，门槛留约 5 倍余量；逐格走 C API 的旧打包（p95 约 4 ms）会失败。
 */
const MIN_PARSE_MBPS_PER_UNIT = 40;
const MAX_READ_P95_MS_PER_UNIT = 0.4;

/** 本机标尺：固定的整数 / 内存工作量，取多轮最快一轮（同 differ-perf.test.ts）。 */
function calibrate(batches = 15): number {
  const buffer = new Uint8Array(256 * 1024);
  for (let index = 0; index < buffer.length; index += 1) buffer[index] = (index * 31) & 0xff;
  let fastest = Number.POSITIVE_INFINITY;
  let sink = 0;
  for (let batch = 0; batch < batches + 5; batch += 1) {
    const begin = performance.now();
    for (let round = 0; round < 8; round += 1) {
      let hash = 0x811c9dc5;
      for (let index = 0; index < buffer.length; index += 1) {
        hash = Math.imul(hash ^ (buffer[index] ?? 0), 0x01000193);
        buffer[index] = (hash >>> 24) & 0xff;
      }
      sink ^= hash;
    }
    if (batch >= 5) fastest = Math.min(fastest, performance.now() - begin);
  }
  if (sink === 0.5) throw new Error("标尺结果被优化掉了");
  return fastest;
}

function percentile(samples: readonly number[], q: number): number {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)] ?? Number.NaN;
}

const encoder = new TextEncoder();
const stream = floodStream(COLS, ROWS).map((chunk) => encoder.encode(chunk));
const streamBytes = stream.reduce((sum, chunk) => sum + chunk.byteLength, 0) * PASSES;

async function measure() {
  const runtime = await createVtRuntime(await loadVtModule());
  const run = () => {
    const vt = runtime.createTerminal(COLS, ROWS, RECENT_SCROLLBACK_LINES);
    const screen = new ScreenWriter(COLS, ROWS);
    const parse: number[] = [];
    const read: number[] = [];
    for (let pass = 0; pass < PASSES; pass += 1)
      for (const chunk of stream) {
        const begin = performance.now();
        vt.write(chunk);
        const parsed = performance.now();
        screen.publish(vt.capture(), vt.title);
        read.push(performance.now() - parsed);
        parse.push(parsed - begin);
      }
    vt.free();
    return { parse, read };
  };
  run(); // 预热（JIT、wasm 分配器），不计。
  const { parse, read } = run();
  const parseMs = parse.reduce((sum, value) => sum + value, 0);
  return {
    batches: read.length,
    streamMiB: Math.round((streamBytes / 2 ** 20) * 100) / 100,
    parseMBps: Math.round(streamBytes / 1e6 / (parseMs / 1000)),
    readP50: Math.round(percentile(read, 0.5) * 1000) / 1000,
    readP95: Math.round(percentile(read, 0.95) * 1000) / 1000,
  };
}

function violations(unit: number, report: Awaited<ReturnType<typeof measure>>): string[] {
  const failures: string[] = [];
  const minParse = MIN_PARSE_MBPS_PER_UNIT / unit;
  const maxRead = MAX_READ_P95_MS_PER_UNIT * unit;
  if (report.parseMBps < minParse)
    failures.push(`解析 ${report.parseMBps} MB/s，低于门槛 ${minParse.toFixed(1)} MB/s`);
  if (report.readP95 > maxRead)
    failures.push(`每批读屏 p95 ${report.readP95} ms，超过门槛 ${maxRead.toFixed(3)} ms`);
  return failures;
}

describe.runIf(available)("本地终端引擎性能门槛", () => {
  it("240×70 刷屏流：解析吞吐与每批读屏耗时在门槛内", { timeout: 60_000 }, async () => {
    const unit = calibrate();
    const report = await measure();
    console.log(`[perf] ${JSON.stringify({ unitMs: Math.round(unit * 1000) / 1000, ...report })}`);
    expect(report.batches).toBe(322);
    expect(report.streamMiB).toBeGreaterThan(0.9);
    const first = violations(unit, report);
    if (first.length === 0) return;
    // 与 differ-perf 一样重测一次：质量门里多个测试并行时偶有调度抖动，两次都超才算回退。
    const retry = await measure();
    console.log(`[perf] 重测 ${JSON.stringify(retry)}`);
    expect(violations(unit, retry)).toEqual([]);
  });
});
