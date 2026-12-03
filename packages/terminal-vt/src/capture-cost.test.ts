import { describe, expect, it } from "vitest";

import { floodStream } from "../test/streams.ts";
import { loadVtModule, vtWasmPath } from "./node.ts";
import { ScreenWriter } from "./screen.ts";
import { RECENT_SCROLLBACK_LINES, VtRuntime, WRITE_SLICE_BYTES } from "./vt.ts";

// 读屏成本（ADR-0028）：按操作数断言，不看墙钟——负载高、机器慢时结论不变。
// - 每批读屏只跨一次 wasm 边界打包（capture + info + 三块缓冲的地址），次数与网格大小无关；逐格走 C API 的
//   旧打包（每格一次调用）会让次数随格子数增长。
// - 写入按 ≤64 KB 切片，每片一次 `sigo_vt_write`。
// - 读屏只重打包变过的行：只改一行时脏行数是 1。
// 吞吐与每批耗时的墙钟读数改在 `pnpm --filter @sigo/terminal-vt bench` 里量（scripts/bench.ts），只报告。
const available = vtWasmPath() !== undefined || process.env.CI !== undefined;

/** 包一层计数：记下每个 wasm 导出被调用的次数。 */
function counting(instance: WebAssembly.Instance) {
  const calls = new Map<string, number>();
  const exports: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(instance.exports)) {
    exports[name] =
      typeof value === "function"
        ? (...args: unknown[]) => {
            calls.set(name, (calls.get(name) ?? 0) + 1);
            return (value as (...inner: unknown[]) => unknown)(...args);
          }
        : value;
  }
  const wrapped = { exports } as unknown as WebAssembly.Instance;
  return { wrapped, calls };
}

async function countedRuntime() {
  const instance = await WebAssembly.instantiate(await loadVtModule(), {});
  const { wrapped, calls } = counting(instance);
  return { runtime: new VtRuntime(wrapped), calls };
}

function total(calls: Map<string, number>) {
  return [...calls.values()].reduce((sum, count) => sum + count, 0);
}

const encoder = new TextEncoder();

describe.runIf(available)("本地终端引擎读屏成本", () => {
  it("刷屏流每批读屏的 wasm 调用次数固定，与网格大小无关", async () => {
    const perBatch = new Map<string, number[]>();
    for (const [cols, rows] of [
      [80, 24],
      [240, 70],
    ] as const) {
      const { runtime, calls } = await countedRuntime();
      const vt = runtime.createTerminal(cols, rows, RECENT_SCROLLBACK_LINES);
      const screen = new ScreenWriter(cols, rows);
      const counts: number[] = [];
      for (const chunk of floodStream(cols, rows).map((text) => encoder.encode(text))) {
        vt.write(chunk);
        calls.clear();
        screen.publish(vt.capture(), vt.title);
        counts.push(total(calls));
      }
      vt.free();
      perBatch.set(`${cols}x${rows}`, counts);
    }
    for (const counts of perBatch.values()) expect(new Set(counts)).toEqual(new Set([5]));
  });

  it("写入按 64 KB 切片，每片一次 wasm 写入", async () => {
    const { runtime, calls } = await countedRuntime();
    const vt = runtime.createTerminal(80, 24);
    calls.clear();
    vt.write(new Uint8Array(WRITE_SLICE_BYTES * 2 + 1).fill(0x61));
    expect(calls.get("sigo_vt_write")).toBe(3);
    vt.free();
  });

  it("只改一行时读屏只重打包这一行", async () => {
    const { runtime } = await countedRuntime();
    const vt = runtime.createTerminal(240, 70);
    // 光标先停在第 10 行，再在这一行写字：光标所在行之外都不该重打包。
    vt.write(encoder.encode("\x1b[2J\x1b[10;1H"));
    vt.capture(true);
    vt.write(encoder.encode("hello"));
    const frame = vt.capture();
    expect(frame.dirtyRows).toBe(1);
    expect(
      [...frame.dirty].map((flag, row) => (flag === 1 ? row : -1)).filter((row) => row >= 0),
    ).toEqual([9]);
    vt.free();
  });
});
