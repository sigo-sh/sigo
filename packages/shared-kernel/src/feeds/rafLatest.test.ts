/**
 * createRafLatest：一帧多推坍缩为一次 flush 且取最新值（latest-wins）、cancel 取消挂起帧。
 * rAF 用手动桩驱动，flush 时机完全确定。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createRafLatest } from "./rafLatest";

let frameCb: FrameRequestCallback | null = null;

beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    frameCb = cb;
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {
    frameCb = null;
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  frameCb = null;
});

/** 驱动一帧；`now` = 传给 rAF 回调的帧时刻（节流用的时基就是它）。 */
function flushFrame(now = 0): void {
  const cb = frameCb;
  frameCb = null;
  cb?.(now);
}

describe("createRafLatest", () => {
  it("一帧内多次 push 只 flush 一次，且为最新值", () => {
    const flushed: string[] = [];
    const raf = createRafLatest<string>((v) => flushed.push(v));

    raf.push("a");
    raf.push("b");
    raf.push("c");
    expect(flushed).toEqual([]); // 帧未到不 flush

    flushFrame();
    expect(flushed).toEqual(["c"]); // 取最新，中间值丢弃
  });

  it("跨帧各 flush 一次", () => {
    const flushed: number[] = [];
    const raf = createRafLatest<number>((v) => flushed.push(v));

    raf.push(1);
    flushFrame();
    raf.push(2);
    flushFrame();
    expect(flushed).toEqual([1, 2]);
  });

  it("cancel 取消挂起帧，不再 flush", () => {
    const flushed: string[] = [];
    const raf = createRafLatest<string>((v) => flushed.push(v));

    raf.push("a");
    raf.cancel();
    expect(frameCb).toBeNull();
    flushFrame(); // 无挂起回调
    expect(flushed).toEqual([]);
  });
});

describe("createRafLatest —— minIntervalMs 节流", () => {
  it("首帧不节流（冷启动不白等一个窗口）", () => {
    const flushed: string[] = [];
    const raf = createRafLatest<string>((v) => flushed.push(v), { minIntervalMs: 150 });

    raf.push("a");
    flushFrame(1000);
    expect(flushed).toEqual(["a"]);
  });

  it("窗口未满的帧不 flush，而是继续排帧等待（保持 rAF 驱动）", () => {
    const flushed: string[] = [];
    const raf = createRafLatest<string>((v) => flushed.push(v), { minIntervalMs: 150 });

    raf.push("a");
    flushFrame(1000);

    raf.push("b");
    flushFrame(1016); // +16ms，窗口未满
    flushFrame(1032);
    expect(flushed).toEqual(["a"]);
    // 未 flush 的那一帧必须仍挂着——否则 trailing 就丢了。
    expect(frameCb).not.toBeNull();
  });

  it("窗口满后 flush 期间的最新值（trailing 不丢，中间值丢弃）", () => {
    const flushed: string[] = [];
    const raf = createRafLatest<string>((v) => flushed.push(v), { minIntervalMs: 150 });

    raf.push("a");
    flushFrame(1000);

    raf.push("b");
    flushFrame(1050);
    raf.push("c");
    flushFrame(1100);
    raf.push("d");
    flushFrame(1160); // 距上次 flush ≥150ms

    expect(flushed).toEqual(["a", "d"]);
  });

  it("push 停止后最后一帧仍会 flush（trailing flush 不丢最后一帧）", () => {
    const flushed: string[] = [];
    const raf = createRafLatest<string>((v) => flushed.push(v), { minIntervalMs: 150 });

    raf.push("a");
    flushFrame(1000);
    raf.push("last"); // 此后再无 push
    flushFrame(1016); // 窗口未满 → 继续等

    flushFrame(1200);
    expect(flushed).toEqual(["a", "last"]);
    expect(frameCb).toBeNull(); // 已流干，不再空转排帧
  });

  it("静默一段时间后的单次 push 立即 flush（不为陈年的 lastFlush 补等）", () => {
    const flushed: string[] = [];
    const raf = createRafLatest<string>((v) => flushed.push(v), { minIntervalMs: 150 });

    raf.push("a");
    flushFrame(1000);

    raf.push("b");
    flushFrame(9000);
    expect(flushed).toEqual(["a", "b"]);
  });

  it("cancel 清干净：挂起帧、暂存值、节流时基一并归零", () => {
    const flushed: string[] = [];
    const raf = createRafLatest<string>((v) => flushed.push(v), { minIntervalMs: 150 });

    raf.push("a");
    flushFrame(1000);
    raf.push("b");
    raf.cancel();
    expect(frameCb).toBeNull();
    flushFrame(1016);
    expect(flushed).toEqual(["a"]);

    // 时基已归零 ⇒ 重新使用时又是「首帧不节流」，不受 cancel 前那次 flush 的窗口牵连。
    raf.push("c");
    flushFrame(1020);
    expect(flushed).toEqual(["a", "c"]);
  });

  it("无选项时行为不变：每帧一 flush（既有调用方零影响）", () => {
    const flushed: number[] = [];
    const raf = createRafLatest<number>((v) => flushed.push(v));

    raf.push(1);
    flushFrame(1000);
    raf.push(2);
    flushFrame(1001); // 仅隔 1ms 也照 flush
    expect(flushed).toEqual([1, 2]);
  });
});
