import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { featureStream } from "../test/streams.ts";
import {
  createTerminalEngine,
  type EngineEvent,
  type EngineOptions,
  type TerminalEngine,
} from "./engine.ts";
import { INFO, modeBit } from "./layout.ts";
import { loadVtModule, nodeWorkerPort, vtWasmPath } from "./node.ts";
import { HEADER, ScreenReader } from "./screen.ts";
import { packedLines } from "./vt.ts";
import { PUBLISH_INTERVAL_MS, startVtWorker } from "./worker.ts";

const available = vtWasmPath() !== undefined || process.env.CI !== undefined;
const encoder = new TextEncoder();
let module: WebAssembly.Module;
let engine: TerminalEngine | undefined;

function start(events: EngineEvent[] = [], options: Partial<EngineOptions> = {}): TerminalEngine {
  engine = createTerminalEngine({
    module,
    spawn: () => nodeWorkerPort(),
    workers: 2,
    onEvent: (event) => events.push(event),
    ...options,
  });
  return engine;
}

/**
 * Engine whose parser worker runs on this thread using a supplied clock for publish intervals:
 * elapsed time is controlled by the test instead of real wall-clock waits, avoiding jitter under load.
 */
function startOnClock(now: () => number): TerminalEngine {
  return start([], {
    spawn: () => {
      let handler: ((message: unknown) => void) | undefined;
      let toEngine: ((message: unknown) => void) | undefined;
      startVtWorker(
        {
          postMessage: (message, transfer) => {
            const copy = structuredClone(message, { transfer: transfer ?? [] });
            queueMicrotask(() => toEngine?.(copy));
          },
          onMessage: (next) => {
            handler = next;
          },
        },
        { now },
      );
      return {
        postMessage: (message, transfer) => {
          const copy = structuredClone(message, { transfer: transfer ?? [] });
          queueMicrotask(() => handler?.(copy));
        },
        listen: (next) => {
          toEngine = next;
        },
        terminate: () => {},
      };
    },
  });
}

function reader(target: TerminalEngine, id: string): ScreenReader {
  const buffer = target.screen(id);
  if (!buffer) throw new Error(`${id} 还没有屏幕缓冲`);
  return new ScreenReader(buffer);
}

function read(screen: ScreenReader) {
  const snapshot = screen.read();
  if (!snapshot) throw new Error("读到写到一半的屏幕");
  return snapshot;
}

describe.runIf(available)("本地终端引擎（解析 worker 池）", () => {
  beforeAll(async () => {
    module = await loadVtModule();
  });

  afterEach(() => {
    engine?.dispose();
    engine = undefined;
  });

  it("挂载后从 SAB 读到屏幕文字、光标、模式位、kitty 标志与标题", async () => {
    const target = start();
    target.mount("a", { cols: 40, rows: 6 });
    target.write("a", encoder.encode("\x1b]2;编译\x07hello 终端\r\nsecond\x1b[?2004h\x1b[>3u"));
    await target.flush();
    const screen = reader(target, "a");
    const snapshot = read(screen);
    expect(screen.lines()).toEqual(["hello 终端", "second", "", "", "", ""]);
    expect([snapshot.cols, snapshot.rows]).toEqual([40, 6]);
    expect([snapshot.info[INFO.cursorX], snapshot.info[INFO.cursorY]]).toEqual([6, 1]);
    expect((snapshot.info[INFO.modes] ?? 0) & modeBit(2004)).not.toBe(0);
    expect(snapshot.info[INFO.kitty]).toBe(3);
    expect(snapshot.title).toBe("编译");
  });

  it("增量读：只有重写过的行出现在 changedRows", async () => {
    const target = start();
    target.mount("a", { cols: 20, rows: 5 });
    target.write("a", encoder.encode("one\r\ntwo\r\nthree"));
    await target.flush();
    const screen = reader(target, "a");
    expect(read(screen).changedRows).toEqual([0, 1, 2, 3, 4]);
    target.write("a", encoder.encode("\x1b[1;1HONE"));
    await target.flush();
    const next = read(screen);
    expect(next.changedRows).toContain(0);
    expect(next.changedRows).not.toContain(1);
    expect(screen.lines().slice(0, 3)).toEqual(["ONE", "two", "three"]);
  });

  it("连续输出按发布间隔合并成少数几帧，flush 后画面完整（SIGO-296）", async () => {
    let clock = 0;
    const target = startOnClock(() => clock);
    target.mount("a", { cols: 40, rows: 6 });
    await target.flush();
    const screen = reader(target, "a");
    const before = read(screen).frame;
    // During floods, core forwards data in PTY-read chunks (a few KB) spaced fractions of a millisecond apart; publishing every chunk
    // would make the parser worker re-read the screen and wake the main thread repeatedly. Here 200 chunks spread across 60 ms on a fake clock (0.3 ms each) coalesce into at most a dozen frames.
    const spread = 200 * 0.3;
    for (let line = 0; line < 200; line += 1) {
      target.write("a", encoder.encode(`line ${line}\r\n`));
      clock += 0.3;
      // Yield so the worker pump (MessageChannel macrotask) can process this chunk. Missing a turn only coalesces more,
      // and the assertion is an upper bound so load only weakens it rather than flaking; the fake clock decouples interval expiry from wall time.
      await new Promise((resolve) => setImmediate(resolve));
      await new Promise((resolve) => setImmediate(resolve));
    }
    await target.flush();
    const after = read(screen);
    expect(after.frame - before).toBeLessThanOrEqual(Math.ceil(spread / PUBLISH_INTERVAL_MS) + 3);
    expect(screen.lines().at(-2)).toBe("line 199");
  });

  it("同一轮里连续喂给同一终端的字节合成一条消息交给 worker，与改尺寸等操作的先后不变（SIGO-296）", async () => {
    const posted: string[] = [];
    const target = start([], {
      spawn: () => {
        const port = nodeWorkerPort();
        return {
          ...port,
          postMessage: (message, transfer) => {
            posted.push(message.t === "write" ? `write ${message.id}` : message.t);
            port.postMessage(message, transfer);
          },
        };
      },
    });
    target.mount("a", { cols: 20, rows: 4 });
    target.mount("b", { cols: 20, rows: 4 });
    await target.flush();
    posted.length = 0;
    for (let index = 0; index < 50; index += 1) {
      target.write("a", encoder.encode("a"));
      target.write("b", encoder.encode("b"));
    }
    target.resize("a", 10, 4);
    target.write("a", encoder.encode("\r\nafter"));
    await target.flush();
    expect(posted.filter((message) => message !== "flush")).toEqual([
      "write a",
      "write b",
      "resize",
      "write a",
    ]);
    const screen = reader(target, "a");
    read(screen);
    // 50 'a's fill 20 columns (overflowing into scrollback), then shrink to 10 columns; the last line is "after".
    expect(screen.lines().at(-1)).toBe("after");
    const other = reader(target, "b");
    read(other);
    expect(other.lines().join("")).toContain("b".repeat(10));
  });

  it("安静之后的一段输出不等 flush 立即发布，间隔内的合并到间隔末尾（回显不排在合并间隔后面）", async () => {
    // Fake clock: worker runs on this thread and computes publish intervals from the fake clock, decoupling quiet periods from wall time under load.
    let clock = 0;
    const target = startOnClock(() => clock);
    target.mount("a", { cols: 40, rows: 6 });
    await target.flush();
    const words = new Int32Array(target.screen("a") ?? new SharedArrayBuffer(4));
    const screen = reader(target, "a");
    /** Write output and wait for the screen SAB frame counter to change (event-driven, no custom timeout; hangs are caught by the test timeout). */
    const published = async (text: string) => {
      const frame = Atomics.load(words, HEADER.frame);
      target.write("a", encoder.encode(text));
      return Atomics.waitAsync(words, HEADER.frame, frame).value;
    };

    // Past the interval since last publish: publishes immediately without waiting for flush or timers.
    clock += PUBLISH_INTERVAL_MS * 10;
    expect(await published("x")).toBe("ok");
    read(screen);
    expect(screen.lines()[0]).toBe("x");

    // Within the interval (fake clock unchanged): hold off publishing until the trailing publish fires once the clock passes the interval.
    const frame = Atomics.load(words, HEADER.frame);
    target.write("a", encoder.encode("y"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(Atomics.load(words, HEADER.frame)).toBe(frame);
    const woke = Atomics.waitAsync(words, HEADER.frame, frame);
    clock += PUBLISH_INTERVAL_MS;
    expect(await woke.value).toBe("ok");
    read(screen);
    expect(screen.lines()[0]).toBe("xy");
  });

  it("网格超出容量时换一块 SAB，经 screen 事件给出", async () => {
    const events: EngineEvent[] = [];
    const target = start(events);
    target.mount("a", { cols: 20, rows: 5 });
    await target.flush();
    const first = target.screen("a");
    target.resize("a", 120, 40);
    target.write("a", encoder.encode("w".repeat(100)));
    await target.flush();
    const second = target.screen("a");
    expect(second).not.toBe(first);
    expect(events.filter((event) => event.kind === "screen").map((event) => event.buffer)).toEqual([
      first,
      second,
    ]);
    const snapshot = read(new ScreenReader(second ?? new SharedArrayBuffer(0)));
    expect([snapshot.cols, snapshot.rows]).toEqual([120, 40]);
  });

  it("标题、响铃、OSC 52 经事件给出", async () => {
    const events: EngineEvent[] = [];
    const target = start(events);
    target.mount("a", { cols: 20, rows: 5 });
    target.write("a", encoder.encode("\x1b]0;t1\x07\x07\x1b]52;c;Y29weQ==\x07"));
    await target.flush();
    expect(events.filter((event) => event.kind !== "screen")).toEqual([
      { kind: "title", id: "a", title: "t1" },
      { kind: "bell", id: "a" },
      { kind: "clipboard", id: "a", target: "standard", text: "copy" },
    ]);
  });

  it("读历史与搜索", async () => {
    const target = start();
    target.mount("a", { cols: 30, rows: 4 });
    let text = "";
    for (let line = 0; line < 20; line += 1)
      text += `row ${line}${line === 3 ? " Needle" : ""}\r\n`;
    target.write("a", encoder.encode(text));
    await target.flush();
    const snapshot = read(reader(target, "a"));
    const scrollback = snapshot.info[INFO.scrollback] ?? 0;
    expect(scrollback).toBe(17);
    const history = await target.history("a", 0, 5);
    expect(packedLines(history.cells, history.extras, history.cols, history.rows)).toEqual([
      "row 0",
      "row 1",
      "row 2",
      "row 3 Needle",
      "row 4",
    ]);
    expect((await target.search("a", "needle")).matches).toEqual([
      { start: { x: 6, y: 3 }, end: { x: 11, y: 3 } },
    ]);
    expect((await target.search("a", "needle", { caseSensitive: true })).total).toBe(0);
  });

  it("历史与搜索结果带上与 SAB 同一帧的帧号、历史行数；同步输出压着发布时标为 held", async () => {
    const target = start();
    target.mount("a", { cols: 30, rows: 4 });
    let text = "";
    for (let line = 0; line < 10; line += 1) text += `line ${line}\r\n`;
    target.write("a", encoder.encode(text));
    // Don't flush: search must publish backlogged frames first so coordinates align with the SAB.
    const found = await target.search("a", "line 2");
    const snapshot = read(reader(target, "a"));
    expect(found).toMatchObject({
      total: 1,
      frame: snapshot.frame,
      scrollback: snapshot.info[INFO.scrollback],
      held: false,
    });
    expect(found.scrollback).toBe(7);
    expect(found.matches[0]?.start.y).toBe(2);

    target.write("a", encoder.encode("\x1b[?2026hmore\r\nlines\r\n"));
    const held = await target.history("a", 0, 2);
    expect(held.held).toBe(true);
    expect(held.frame).toBe(read(reader(target, "a")).frame);
    target.write("a", encoder.encode("\x1b[?2026l"));
    const released = await target.search("a", "lines");
    expect(released.held).toBe(false);
    expect(released.frame).toBeGreaterThan(held.frame);
    expect(released.scrollback).toBe(9);
  });

  it("worker 超过内存上限后重建，重新挂流后屏幕与重建前一致，另一个 worker 不受影响", async () => {
    const events: EngineEvent[] = [];
    const probe = start();
    probe.mount("probe", { cols: 10, rows: 2 });
    const [{ memoryBytes: baseline } = { memoryBytes: 0 }] = await probe.stats();
    probe.dispose();

    const limit = baseline + 8 * 1024 * 1024;
    const target = start(events, { memoryLimitBytes: limit });
    const stream = encoder.encode(featureStream());
    // Least-loaded assignment: a -> worker 0, b -> worker 1, c -> worker 0.
    target.mount("a", { cols: 60, rows: 20 });
    target.mount("b", { cols: 60, rows: 20 });
    target.mount("c", { cols: 200, rows: 50 });
    target.write("a", stream);
    target.write("b", stream);
    await target.flush();
    const before = reader(target, "a");
    read(before);
    const expected = before.lines();
    const bBuffer = target.screen("b");

    // Flood c with colored scrollback to push worker 0 over the memory limit.
    let flood = "";
    for (let line = 0; line < 20000; line += 1)
      flood += `\x1b[3${line % 8};4${(line + 3) % 8}m${String(line).padStart(6)} ${"█▓▒░".repeat(45)}\x1b[0m\r\n`;
    target.write("c", encoder.encode(flood));
    await expect(target.flush()).rejects.toThrow("recreated");

    const remount = events.find((event) => event.kind === "remount");
    expect(remount).toEqual({ kind: "remount", ids: ["a", "c"], reason: "memory" });
    // Caller re-streams as specified: replay the same bytes from the beginning.
    target.write("a", stream);
    await target.flush();
    const after = reader(target, "a");
    expect(after.buffer).not.toBe(before.buffer);
    read(after);
    expect(after.lines()).toEqual(expected);
    expect(target.screen("b")).toBe(bBuffer);
    const stats = await target.stats();
    expect(stats.every((worker) => worker.memoryBytes < limit)).toBe(true);
  });
});
