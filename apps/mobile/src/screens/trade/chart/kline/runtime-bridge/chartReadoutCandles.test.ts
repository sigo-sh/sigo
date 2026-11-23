// SIGLA-545：OHLC 读数缓存原语——升序合并（同 t 覆盖）、上限裁剪、crosshair 落点定位。
import { describe, expect, it } from "vitest";

import type { Candle } from "@sigla/shared-kernel";

import { mergeCandles, selectReadoutCandle } from "./chartReadoutCandles";

const MINUTE = 60_000;

function candle(t: number, close: string): Candle {
  return {
    t,
    T: t + 15 * MINUTE - 1,
    s: "ETH",
    i: "15m",
    o: "100",
    c: close,
    h: "110",
    l: "90",
    v: "1.5",
    n: 7,
  };
}

describe("mergeCandles", () => {
  it("乱序到达也保持按 t 升序", () => {
    let cache = mergeCandles([], [candle(300, "c"), candle(100, "a")]);
    cache = mergeCandles(cache, [candle(200, "b")]);
    expect(cache.map((entry) => entry.t)).toEqual([100, 200, 300]);
  });

  it("同一根重发时覆盖而不是追加（未收盘那根每 tick 都会重发）", () => {
    let cache = mergeCandles([], [candle(100, "first")]);
    cache = mergeCandles(cache, [candle(100, "second")]);
    expect(cache).toHaveLength(1);
    expect(cache[0].c).toBe("second");
  });

  it("整批更旧的历史翻页并进来仍然有序（TV 回拖的常态）", () => {
    const cache = mergeCandles(
      [candle(300, "c"), candle(400, "d")],
      [candle(100, "a"), candle(200, "b")],
    );
    expect(cache.map((entry) => entry.t)).toEqual([100, 200, 300, 400]);
  });

  it("超过上限时从最旧一端裁掉", () => {
    const cache = mergeCandles([], [candle(100, "a"), candle(200, "b"), candle(300, "c")], 2);
    expect(cache.map((entry) => entry.t)).toEqual([200, 300]);
  });

  it("空输入原样返回同一份引用（不制造无意义的新数组）", () => {
    const cache = mergeCandles([], [candle(100, "a")]);
    expect(mergeCandles(cache, [])).toBe(cache);
  });
});

describe("selectReadoutCandle", () => {
  const cache = [candle(100, "a"), candle(200, "b"), candle(300, "c")];

  it("零 bar 返回 undefined（SIGLA-82 崩页那条路径的守卫）", () => {
    expect(selectReadoutCandle([], undefined)).toBeUndefined();
    expect(selectReadoutCandle([], 250)).toBeUndefined();
  });

  it("没有 crosshair 时取最新一根", () => {
    expect(selectReadoutCandle(cache, undefined)?.t).toBe(300);
  });

  it("crosshair 落点取该点所在那根（最后一根 t <= 落点）", () => {
    expect(selectReadoutCandle(cache, 200)?.t).toBe(200);
    expect(selectReadoutCandle(cache, 250)?.t).toBe(200);
    expect(selectReadoutCandle(cache, 999)?.t).toBe(300);
  });

  it("crosshair 落在缓存首根之前 → undefined（不拿最旧那根冒充）", () => {
    // 缓存满了以后 TV 还能往回画我们已裁掉的区段；退回首根会把别的 bar 的价格
    // 说成十字线下那根，比印 `—` 更糟。
    expect(selectReadoutCandle(cache, 50)).toBeUndefined();
  });
});
