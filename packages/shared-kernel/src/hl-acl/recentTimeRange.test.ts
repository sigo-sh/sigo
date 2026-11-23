import { describe, expect, it, vi } from "vitest";

import { readRecentTimeRange, type TimeRangePage } from "./recentTimeRange";

const PAGE = 3;

/** 按 HL 语义模拟时间范围 info：[start, end] 闭区间、升序、单次至多 PAGE 条。 */
function fakeReadPage(times: readonly number[]) {
  return vi.fn((start: number, end: number): Promise<TimeRangePage<number>> => {
    const rows = times.filter((t) => t >= start && t <= end).slice(0, PAGE);
    return Promise.resolve({ rows, isFull: rows.length >= PAGE, lastTime: rows.at(-1) ?? null });
  });
}

describe("readRecentTimeRange", () => {
  it("整个窗口不满一页：一次请求，coversFrom = null", async () => {
    const readPage = fakeReadPage([10, 20]);

    const read = await readRecentTimeRange({
      readPage,
      floor: 0,
      now: 100,
      initialSpanMs: 10,
      target: PAGE,
    });

    expect(readPage).toHaveBeenCalledOnce();
    expect(readPage).toHaveBeenCalledWith(0, 100);
    expect(read).toEqual({ rows: [10, 20], coversFrom: null });
  });

  it("满页：从 now 反向按 span 翻倍回看，凑齐 target 即停，拿到的是最近的记录", async () => {
    const readPage = fakeReadPage([1, 2, 3, 4, 91, 95, 99]);

    const read = await readRecentTimeRange({
      readPage,
      floor: 0,
      now: 100,
      initialSpanMs: 5,
      target: PAGE,
    });

    // 窗口 [96,100] → [86,95]：99 + 91,95 凑齐 3 条
    expect(readPage.mock.calls).toEqual([
      [0, 100],
      [96, 100],
      [86, 95],
    ]);
    expect(read).toEqual({ rows: [99, 91, 95], coversFrom: 86 });
  });

  it("窗口内满页从末条时间本身续读：页尾同一时刻被切开的那批不丢（重读行留给调用方去重）", async () => {
    // 50 时刻两条（a / b），首页上限恰在两者之间切开
    const rows = [
      { t: 1, id: "1" },
      { t: 2, id: "2" },
      { t: 50, id: "50a" },
      { t: 50, id: "50b" },
      { t: 60, id: "60" },
    ];
    const readPage = vi.fn((start: number, end: number) => {
      const page = rows.filter((r) => r.t >= start && r.t <= end).slice(0, PAGE);
      return Promise.resolve({
        rows: page,
        isFull: page.length >= PAGE,
        lastTime: page.at(-1)?.t ?? null,
      });
    });

    const read = await readRecentTimeRange({
      readPage,
      floor: 0,
      now: 100,
      initialSpanMs: 200,
      target: PAGE,
    });

    expect(new Set(read.rows.map((r) => r.id))).toEqual(new Set(["1", "2", "50a", "50b", "60"]));
  });

  it("整页同一时刻时 +1 续读，不原地打转", async () => {
    const readPage = fakeReadPage([7, 7, 7, 8]);

    const read = await readRecentTimeRange({
      readPage,
      floor: 0,
      now: 10,
      initialSpanMs: 100,
      target: PAGE,
    });

    expect(read.rows).toContain(8);
  });
});
