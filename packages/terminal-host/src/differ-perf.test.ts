import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";
import { z } from "zod";

import { loadTerminalHost, type NativeScreenDiffer } from "./native.ts";

// Host 差分层性能门禁（SIGO-175 review P3）：不接 core，给原生差分器（`ScreenDiffer`）离线喂一段确定性的
// VT 流（240×70，持续刷屏 + 底部状态行改写 + 光标显隐 + 16 / 256 / 真彩色 + 中文 + 周期性整屏重画），
// 每批「写入字节 → 取走这一批差分帧」计一次耗时（VT 解析 + 差分 + 编码 + 历史帧）；再测整屏快照
// （订阅恢复、切回时的那一批）。换算成本机标尺倍数后与 perf/<平台>-<架构>.json 比，方法同渲染器门禁
// （SIGO-154）：2.5 倍阈值、1ms 余量、超阈值重测一次，两次都超的项才失败；缺本平台基线只告警。
// 门禁比总耗时（均值 × 批数）：单批只有零点几毫秒，按单批比 1ms 余量会吞掉数倍回退。
// 更新基线（仓库根目录）：SIGO_PERF_UPDATE=1 pnpm exec vitest run --project terminal-host packages/terminal-host/src/differ-perf.test.ts

const host = loadTerminalHost();
const required = host.kind === "loaded" || process.env.CI !== undefined;

const COLS = 240;
const ROWS = 70;
const STREAM_BATCHES = 160;
const PASSES = 2;
const SNAPSHOTS = 40;
const RELATIVE_LIMIT = 2.5;
const ABSOLUTE_SLACK_MS = 1;
const target = `${process.platform}-${process.arch}`;
const baselinePath = fileURLToPath(new URL(`../perf/${target}.json`, import.meta.url));

/** 确定性伪随机（mulberry32）：同一种子每次生成同一段流。 */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WORDS = [
  "const",
  "value",
  "终端",
  "render",
  "=>",
  "await",
  "输入法",
  "frame",
  "42",
  "{}",
  "diff",
  "错误：",
  "src/host.rs:118",
  "✓",
  "warning",
];

/** 一种前景色写法：16 色、256 色、真彩色，偶尔带粗体 / 斜体 / 下划线 / 底色。 */
function color(next: () => number): string {
  const pick = next();
  if (pick < 0.4) return `\x1b[${30 + Math.floor(next() * 8)}m`;
  if (pick < 0.65) return `\x1b[38;5;${Math.floor(next() * 256)}m`;
  if (pick < 0.85) {
    const [r, g, b] = [next(), next(), next()].map((value) => Math.floor(value * 256));
    return `\x1b[38;2;${r};${g};${b}m`;
  }
  return (
    ["\x1b[1m", "\x1b[3m", "\x1b[4m", `\x1b[48;5;${232 + Math.floor(next() * 24)}m`][
      Math.floor(next() * 4)
    ] ?? ""
  );
}

/** 一行带色输出，长度不定（有的折行，有的很短）。 */
function outputLine(next: () => number): string {
  let line = "";
  const words = 4 + Math.floor(next() * 24);
  for (let index = 0; index < words; index += 1)
    line += `${color(next)}${WORDS[Math.floor(next() * WORDS.length)] ?? "x"}\x1b[0m `;
  return `${line}\r\n`;
}

/** 像 TUI 那样整屏重画：清屏后按行定位写满。 */
function redraw(next: () => number): string {
  let screen = "\x1b[?25l\x1b[H\x1b[2J";
  for (let row = 1; row < ROWS; row += 1) {
    screen += `\x1b[${row};1H${color(next)}${"│".repeat(1 + Math.floor(next() * 3))}\x1b[0m`;
    screen += outputLine(next).slice(0, -2);
  }
  return `${screen}\x1b[?25h`;
}

/**
 * 确定性的刷屏流：先把滚动区设成上面 69 行、底部一行是状态行；之后每批若干行输出（滚动、进历史）、
 * 一次状态行改写（保存光标 → 定位 → 反显 → 还原），隔几批一次进度行回车改写、光标显隐，
 * 每 40 批一次整屏重画。总量约几百 KB。
 */
function floodStream(): string[] {
  const next = random(175);
  const batches: string[] = [`\x1b[2J\x1b[H\x1b[1;${ROWS - 1}r`];
  for (let batch = 0; batch < STREAM_BATCHES; batch += 1) {
    let chunk = "";
    if (batch % 40 === 39) chunk += redraw(next);
    const lines = 3 + Math.floor(next() * 12);
    for (let line = 0; line < lines; line += 1) chunk += outputLine(next);
    if (batch % 3 === 0)
      chunk += `\x1b[2K\r${color(next)}[${"#".repeat(batch % 60)}${" ".repeat(60 - (batch % 60))}] ${batch}\x1b[0m`;
    if (batch % 7 === 0) chunk += batch % 14 === 0 ? "\x1b[?25l" : "\x1b[?25h";
    chunk += `\x1b7\x1b[${ROWS};1H\x1b[7m ${WORDS[batch % WORDS.length] ?? ""} · 批 ${batch} · ${Math.floor(next() * 100000)} tokens \x1b[K\x1b[0m\x1b8`;
    batches.push(chunk);
  }
  return batches;
}

/**
 * 本机标尺：固定的整数 / 内存工作量（256 KiB 缓冲上的异或移位哈希与字节改写）。先空跑预热到 JIT 优化完，
 * 再取多轮里最快的一轮（最快值受调度与降频干扰最小）。门禁比较「耗时 / 标尺」，抵消机器绝对速度的差别。
 */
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

interface Distribution {
  readonly p50: number;
  readonly p95: number;
  readonly max: number;
  readonly mean: number;
  readonly total: number;
  readonly n: number;
}

const round3 = (value: number) => Math.round(value * 1000) / 1000;

function distribution(samples: readonly number[]): Distribution {
  const sorted = [...samples].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)];
  const total = sorted.reduce((sum, value) => sum + value, 0);
  return {
    p50: round3(at(0.5) ?? Number.NaN),
    p95: round3(at(0.95) ?? Number.NaN),
    max: round3(sorted.at(-1) ?? Number.NaN),
    mean: round3(total / sorted.length),
    total: round3(total),
    n: sorted.length,
  };
}

function createDiffer(): NativeScreenDiffer {
  if (host.kind !== "loaded") throw new Error(host.reason);
  return host.native.createScreenDiffer(COLS, ROWS);
}

const encoder = new TextEncoder();
const stream = floodStream().map((chunk) => encoder.encode(chunk));
const streamBytes = stream.reduce((sum, chunk) => sum + chunk.byteLength, 0);

/** 每批：写入这一批字节、取走差分帧，计一次。流跑 `PASSES` 遍（同一个差分器，历史一直长）。 */
function streamDiff(differ: NativeScreenDiffer) {
  differ.frames();
  const samples: number[] = [];
  let frameBytes = 0;
  for (let pass = 0; pass < PASSES; pass += 1)
    for (const chunk of stream) {
      const begin = performance.now();
      differ.write(chunk);
      const frames = differ.frames();
      samples.push(performance.now() - begin);
      for (const frame of frames) frameBytes += frame.byteLength;
    }
  return { batch: distribution(samples), frameBytes };
}

/** 整屏快照：请求快照、取走这一批（尺寸 + 快照 + 历史重来），计一次。 */
function snapshotDiff(differ: NativeScreenDiffer) {
  const samples: number[] = [];
  for (let index = 0; index < SNAPSHOTS; index += 1) {
    const begin = performance.now();
    differ.requestSnapshot();
    differ.frames();
    samples.push(performance.now() - begin);
  }
  return distribution(samples);
}

interface Report {
  readonly platform: string;
  readonly unitMs: number;
  readonly grid: string;
  readonly streamKiB: number;
  readonly frameKiB: number;
  readonly streaming: Distribution;
  readonly snapshot: Distribution;
}

function measure(): Report {
  const before = calibrate();
  // 先空跑一遍预热（原生代码路径、分配器），不计。
  streamDiff(createDiffer());
  const differ = createDiffer();
  const streaming = streamDiff(differ);
  const snapshot = snapshotDiff(differ);
  const unitMs = round3((before + calibrate()) / 2);
  return {
    platform: target,
    unitMs,
    grid: `${COLS}x${ROWS}`,
    streamKiB: round3((streamBytes * PASSES) / 1024),
    frameKiB: round3(streaming.frameBytes / 1024),
    streaming: streaming.batch,
    snapshot,
  };
}

const total = z.object({ total: z.number().nonnegative() });
const baselineSchema = z.object({
  unitMs: z.number().positive(),
  streaming: total,
  snapshot: total,
});
type Baseline = z.infer<typeof baselineSchema>;

const GATED: Record<string, (report: Baseline) => number> = {
  [`差分器刷屏（${COLS}×${ROWS}，${STREAM_BATCHES * PASSES} 批）总耗时`]: (report) =>
    report.streaming.total,
  [`差分器整屏快照（${SNAPSHOTS} 次）总耗时`]: (report) => report.snapshot.total,
};

function readBaseline(): Baseline | undefined {
  let text: string;
  try {
    text = readFileSync(baselinePath, "utf8");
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
    if (ratio > RELATIVE_LIMIT && actual - expected > ABSOLUTE_SLACK_MS)
      failures.set(
        name,
        `${name}：${actual.toFixed(2)}ms，按基线折算应约 ${expected.toFixed(2)}ms（${ratio.toFixed(2)} 倍，阈值 ${RELATIVE_LIMIT} 倍）`,
      );
  }
  return failures;
}

describe.runIf(required)("Host 差分层性能基线", () => {
  it("刷屏与整屏快照的差分耗时回退不超过阈值", { timeout: 60_000 }, () => {
    const report = measure();
    console.log(`[perf] ${JSON.stringify(report)}`);

    if (process.env["SIGO_PERF_UPDATE"] === "1") {
      mkdirSync(dirname(baselinePath), { recursive: true });
      writeFileSync(baselinePath, `${JSON.stringify(report, null, 2)}\n`);
      return;
    }
    const baseline = readBaseline();
    if (!baseline) {
      // 新平台第一次跑：没有基线就只报告不比较（CI 的 Linux 基线要在该平台上生成）。
      console.warn(`[perf] 缺少基线 perf/${target}.json：用 SIGO_PERF_UPDATE=1 在该平台上生成`);
      return;
    }
    const first = regressions(report, baseline);
    if (first.size === 0) return;
    const retry = measure();
    console.log(`[perf] 重测 ${JSON.stringify(retry)}`);
    const second = regressions(retry, baseline);
    expect([...second].filter(([name]) => first.has(name)).map(([, message]) => message)).toEqual(
      [],
    );
  });
});
