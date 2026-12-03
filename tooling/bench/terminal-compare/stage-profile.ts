// 解析 worker 分段计时基准（SIGO-318）：
// 在真实 @sigo/terminal-vt wasm 运行时上，使用与同机对比完全相同的两个固定载荷
// （seq 1 2000000 与 ~50 MiB SGR+CJK 文本）以及 4+1 多终端分片调度，精确量出：
// 1. 单终端纯解析（vt.write）耗时与吞吐（MiB/s）；
// 2. 每 64 KiB 切片后的读屏 + SAB 拷贝（vt.capture + ScreenWriter.publish）耗时（p50 / p95 / p99）；
// 3. 4 个终端同时消费 64 KiB 刷屏切片时，第 5 个终端单字节回显在同 worker 内的排队延迟。
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { loadVtModule } from "../../../packages/terminal-vt/src/node.ts";
import { ScreenWriter } from "../../../packages/terminal-vt/src/screen.ts";
import {
  createVtRuntime,
  RECENT_SCROLLBACK_LINES,
  WRITE_SLICE_BYTES,
} from "../../../packages/terminal-vt/src/vt.ts";
import { summarizeLatencies } from "../key-to-pixel/stats.ts";
import { DEFAULT_CJK_SGR_BYTES, writeSgrCjkPayload } from "./payload.ts";

const COLS = 120;
const ROWS = 40;
const OUT_DIR = resolve(".scratch/terminal-compare");

function buildSeqBuffer(): Uint8Array {
  const parts: string[] = [];
  for (let i = 1; i <= 2_000_000; i += 1) parts.push(`${i}\n`);
  return new TextEncoder().encode(parts.join(""));
}

interface PayloadProfile {
  readonly name: string;
  readonly bytes: number;
  readonly slices: number;
  readonly totalMs: number;
  readonly parseTotalMs: number;
  readonly publishTotalMs: number;
  readonly effectiveMiBPerSec: number;
  readonly parseOnlyMiBPerSec: number;
  readonly sliceParseMs: ReturnType<typeof summarizeLatencies>;
  readonly slicePublishMs: ReturnType<typeof summarizeLatencies>;
  readonly memoryBytes: number;
}

async function profilePayload(name: string, data: Uint8Array): Promise<PayloadProfile> {
  const runtime = await createVtRuntime(await loadVtModule());
  const vt = runtime.createTerminal(COLS, ROWS, RECENT_SCROLLBACK_LINES);
  const screen = new ScreenWriter(COLS, ROWS);

  // 预热一小段，避免首次 JIT 偏差
  vt.write(data.subarray(0, Math.min(WRITE_SLICE_BYTES, data.byteLength)));
  screen.publish(vt.capture(true), vt.title);

  const sliceParse: number[] = [];
  const slicePublish: number[] = [];
  const totalBegin = performance.now();

  for (let offset = 0; offset < data.byteLength; offset += WRITE_SLICE_BYTES) {
    const chunk = data.subarray(offset, Math.min(offset + WRITE_SLICE_BYTES, data.byteLength));
    const t0 = performance.now();
    vt.write(chunk);
    const t1 = performance.now();
    screen.publish(vt.capture(), vt.title);
    const t2 = performance.now();
    sliceParse.push(t1 - t0);
    slicePublish.push(t2 - t1);
  }

  const totalMs = performance.now() - totalBegin;
  const parseTotalMs = sliceParse.reduce((a, b) => a + b, 0);
  const publishTotalMs = slicePublish.reduce((a, b) => a + b, 0);
  const mib = data.byteLength / (1024 * 1024);
  const memoryBytes = runtime.memoryBytes;
  vt.free();

  return {
    name,
    bytes: data.byteLength,
    slices: sliceParse.length,
    totalMs,
    parseTotalMs,
    publishTotalMs,
    effectiveMiBPerSec: mib / (totalMs / 1000),
    parseOnlyMiBPerSec: mib / (parseTotalMs / 1000),
    sliceParseMs: summarizeLatencies(sliceParse),
    slicePublishMs: summarizeLatencies(slicePublish),
    memoryBytes,
  };
}

/** 模拟 channel/parse worker 的 64 KiB 轮转调度：4 个刷屏终端 + 1 个交互终端回显。 */
async function profileMultiPaneContention(flood: Uint8Array, rounds = 120) {
  const runtime = await createVtRuntime(await loadVtModule());
  const flooders = Array.from({ length: 4 }, () => ({
    vt: runtime.createTerminal(60, 20, RECENT_SCROLLBACK_LINES),
    screen: new ScreenWriter(60, 20),
    offset: 0,
  }));
  const echo = {
    vt: runtime.createTerminal(60, 20, RECENT_SCROLLBACK_LINES),
    screen: new ScreenWriter(60, 20),
  };
  const keyByte = new TextEncoder().encode("x");
  const eraseByte = new TextEncoder().encode("\b \b");

  // 预热
  for (const f of flooders) {
    f.vt.write(flood.subarray(0, WRITE_SLICE_BYTES));
    f.screen.publish(f.vt.capture(true), f.vt.title);
  }
  echo.vt.write(keyByte);
  echo.screen.publish(echo.vt.capture(true), echo.vt.title);

  // 同一个 parse worker 内，一轮 pump 轮转处理 4 个刷屏终端各 64 KiB + 第 5 个终端 1 字节
  const sameWorkerQueueWaitMs: number[] = [];
  const echoOwnMs: number[] = [];
  for (let i = 0; i < rounds; i += 1) {
    const t0 = performance.now();
    for (const f of flooders) {
      const end = Math.min(f.offset + WRITE_SLICE_BYTES, flood.byteLength);
      f.vt.write(flood.subarray(f.offset, end));
      f.screen.publish(f.vt.capture(), f.vt.title);
      f.offset = end >= flood.byteLength ? 0 : end;
    }
    const tBeforeEcho = performance.now();
    echo.vt.write(i % 2 === 0 ? keyByte : eraseByte);
    echo.screen.publish(echo.vt.capture(), echo.vt.title);
    const tAfterEcho = performance.now();
    sameWorkerQueueWaitMs.push(tAfterEcho - t0);
    echoOwnMs.push(tAfterEcho - tBeforeEcho);
  }

  for (const f of flooders) f.vt.free();
  echo.vt.free();

  return {
    rounds,
    sliceBytes: WRITE_SLICE_BYTES,
    sameWorkerPumpTotalMs: summarizeLatencies(sameWorkerQueueWaitMs),
    echoOwnProcessMs: summarizeLatencies(echoOwnMs),
  };
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    options: {
      "cjk-file": { type: "string" },
      output: { type: "string", default: join(OUT_DIR, "stage-vt-profile.json") },
    },
  });

  const cjkPath = values["cjk-file"] ?? join(OUT_DIR, "payloads", "sgr-cjk-50mb.txt");
  await mkdir(join(OUT_DIR, "payloads"), { recursive: true });
  let cjkData: Uint8Array;
  try {
    cjkData = new Uint8Array(await readFile(cjkPath));
  } catch (error: unknown) {
    // 载荷文件尚不存在时按需生成；其他 I/O 错误继续上抛
    if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") throw error;
    await writeSgrCjkPayload(cjkPath, DEFAULT_CJK_SGR_BYTES);
    cjkData = new Uint8Array(await readFile(cjkPath));
  }

  const seqData = buildSeqBuffer();
  const seq = await profilePayload("seq-2m", seqData);
  const cjk = await profilePayload("sgr-cjk-50mb", cjkData);
  const contention = await profileMultiPaneContention(cjkData);

  const report = {
    measuredAt: new Date().toISOString(),
    grid: { cols: COLS, rows: ROWS },
    sliceBytes: WRITE_SLICE_BYTES,
    seq,
    cjk,
    contention,
  };

  await mkdir(resolve(values.output, ".."), { recursive: true });
  await writeFile(values.output, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(JSON.stringify(report, null, 2));
}

await main();
