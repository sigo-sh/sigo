/**
 * createRafAppend：一帧内多批 push 累积合并 flush 一批不丢条、空批 no-op、cancel 清空 buffer。
 * rAF 用手动桩驱动，flush 时机完全确定。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createRafAppend } from "./rafAppend";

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
  vi.useRealTimers();
  vi.unstubAllGlobals();
  frameCb = null;
});

function flushFrame(): void {
  const cb = frameCb;
  frameCb = null;
  cb?.(0);
}

describe("createRafAppend", () => {
  it("一帧内多批累积，flush 一批保序不丢条", () => {
    const batches: ReadonlyArray<number>[] = [];
    const raf = createRafAppend<number>((b) => batches.push(b));

    raf.push([1, 2]);
    raf.push([3]);
    expect(batches).toEqual([]); // 帧未到

    flushFrame();
    expect(batches).toEqual([[1, 2, 3]]); // 一批、保序
  });

  it("空批 push 是 no-op，不开帧", () => {
    const batches: ReadonlyArray<number>[] = [];
    const raf = createRafAppend<number>((b) => batches.push(b));

    raf.push([]);
    expect(frameCb).toBeNull(); // 未排帧
    flushFrame();
    expect(batches).toEqual([]);
  });

  it("flush 后 buffer 清空，下一帧只含新条目", () => {
    const batches: ReadonlyArray<number>[] = [];
    const raf = createRafAppend<number>((b) => batches.push(b));

    raf.push([1]);
    flushFrame();
    raf.push([2]);
    flushFrame();
    expect(batches).toEqual([[1], [2]]);
  });

  it("cancel 取消挂起帧并清空 buffer", () => {
    const batches: ReadonlyArray<number>[] = [];
    const raf = createRafAppend<number>((b) => batches.push(b));

    raf.push([1, 2]);
    raf.cancel();
    expect(frameCb).toBeNull();
    flushFrame();
    expect(batches).toEqual([]); // 挂起帧已取消、buffer 已清
  });

  it("后台 rAF 不执行时由一次性 timeout 合并 flush", () => {
    vi.useFakeTimers();
    // fake timers 会替换 rAF；重新挂手动桩以模拟后台 tab 的 rAF 停摆。
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      frameCb = cb;
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", () => {
      frameCb = null;
    });
    const batches: ReadonlyArray<number>[] = [];
    const raf = createRafAppend<number>((b) => batches.push(b));

    raf.push([1]);
    raf.push([2, 3]);
    vi.advanceTimersByTime(999);
    expect(batches).toEqual([]);

    vi.advanceTimersByTime(1);
    expect(batches).toEqual([[1, 2, 3]]);
    expect(frameCb).toBeNull();
  });
});
