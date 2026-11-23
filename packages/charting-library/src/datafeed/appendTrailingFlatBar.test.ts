import { describe, expect, it } from "vitest";

import type { Bar } from "../index";
import { appendTrailingFlatBar } from "./appendTrailingFlatBar";

const LAST_BAR: Bar = {
  time: 1_791_036_000_000,
  open: 0.624,
  high: 0.624,
  low: 0.227,
  close: 0.227,
  volume: 30,
};

describe("首屏历史尾部平线", () => {
  it("末根过旧时仅追加上一桶的上一收盘零量 bar，保留原历史", () => {
    const bars = [LAST_BAR];
    const result = appendTrailingFlatBar(bars, 1_791_592_200_000, "1h");

    expect(result).toEqual([
      LAST_BAR,
      {
        time: 1_791_586_800_000,
        open: 0.227,
        high: 0.227,
        low: 0.227,
        close: 0.227,
        volume: 0,
      },
    ]);
    expect(bars).toEqual([LAST_BAR]);
  });

  it.each([1_791_586_800_000, 1_791_590_400_000])("末根 %s 已到阈值时原样返回", (time) => {
    const bars = [{ ...LAST_BAR, time }];
    expect(appendTrailingFlatBar(bars, 1_791_592_200_000, "1h")).toBe(bars);
  });

  it("空历史没有可复制的收盘价，仍返回空数组", () => {
    expect(appendTrailingFlatBar([], 1_791_592_200_000, "1h")).toEqual([]);
  });

  it.each([
    ["1w", 1_790_812_800_000],
    ["1M", 1_788_480_000_000],
  ] as const)("%s 按 epoch 桶取上一根，忽略本地自然周/月", (interval, time) => {
    const bars = [{ ...LAST_BAR, time: 1_780_000_000_000 }];
    expect(appendTrailingFlatBar(bars, 1_791_592_200_000, interval).at(-1)).toEqual({
      time,
      open: 0.227,
      high: 0.227,
      low: 0.227,
      close: 0.227,
      volume: 0,
    });
  });
});
