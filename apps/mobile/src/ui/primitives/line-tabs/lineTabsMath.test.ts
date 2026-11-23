import { describe, expect, it } from "vitest";

import {
  contentExtent,
  indicatorAtPosition,
  indicatorMetrics,
  orderedMetrics,
  sameOrderedMetrics,
  scrollOffsetToReveal,
} from "./lineTabsMath";

const LAYOUTS = {
  trending: { x: 0, width: 60 },
  politics: { x: 80, width: 70 },
  sports: { x: 170, width: 55 },
};

describe("indicatorMetrics", () => {
  it("布局表命中选中项时给出该项的 x 与宽度", () => {
    expect(indicatorMetrics(LAYOUTS, "politics")).toEqual({ x: 80, width: 70 });
  });

  it("选中项还没量到时返回 null，指示条保持原位而不是甩回 x=0", () => {
    expect(indicatorMetrics(LAYOUTS, "crypto")).toBeNull();
    expect(indicatorMetrics({}, "trending")).toBeNull();
  });

  it("量到零宽（尚未完成布局）也算没量到", () => {
    expect(indicatorMetrics({ trending: { x: 0, width: 0 } }, "trending")).toBeNull();
  });
});

const KEYS = ["trending", "politics", "sports"];

describe("contentExtent", () => {
  it("取最靠右 trigger 的右边界", () => {
    expect(contentExtent(LAYOUTS, KEYS)).toBe(225);
  });

  it("只认当前这批 option，已消失 option 的旧测量不再撑长内容右缘", () => {
    expect(contentExtent(LAYOUTS, ["trending", "politics"])).toBe(150);
  });

  it("还没量到的 option 跳过", () => {
    expect(contentExtent(LAYOUTS, [...KEYS, "crypto"])).toBe(225);
    expect(contentExtent({}, KEYS)).toBe(0);
  });
});

describe("scrollOffsetToReveal", () => {
  const VIEWPORT = 200;
  const CONTENT = 225;

  it("视口还没量好时不滚", () => {
    expect(
      scrollOffsetToReveal(
        { x: 170, width: 55 },
        { viewportWidth: 0, contentWidth: CONTENT, offset: 0 },
      ),
    ).toBeNull();
  });

  it("选中项完整可见（含余量）时不滚", () => {
    expect(
      scrollOffsetToReveal(
        { x: 80, width: 70 },
        { viewportWidth: VIEWPORT, contentWidth: CONTENT, offset: 20 },
      ),
    ).toBeNull();
  });

  it("右侧出界时滚到刚好露出右缘 + 余量", () => {
    // 右缘 170+55+16 = 241，视口 200 ⇒ 目标 41
    expect(
      scrollOffsetToReveal(
        { x: 170, width: 55 },
        { viewportWidth: VIEWPORT, contentWidth: 400, offset: 0 },
      ),
    ).toBe(41);
  });

  it("左侧出界时滚到刚好露出左缘 - 余量", () => {
    expect(
      scrollOffsetToReveal(
        { x: 80, width: 70 },
        { viewportWidth: VIEWPORT, contentWidth: 400, offset: 120 },
      ),
    ).toBe(64);
  });

  it("目标越过内容末端时钳到最大可滚距离", () => {
    // 裸目标 241-200 = 41，但内容只比视口长 25
    expect(
      scrollOffsetToReveal(
        { x: 170, width: 55 },
        { viewportWidth: VIEWPORT, contentWidth: CONTENT, offset: 0 },
      ),
    ).toBe(25);
  });

  it("目标钳完仍等于当前位置时不滚", () => {
    expect(
      scrollOffsetToReveal(
        { x: 170, width: 55 },
        { viewportWidth: VIEWPORT, contentWidth: CONTENT, offset: 25 },
      ),
    ).toBeNull();
  });

  it("首项左侧余量越过内容起点时钳到 0", () => {
    expect(
      scrollOffsetToReveal(
        { x: 0, width: 60 },
        { viewportWidth: VIEWPORT, contentWidth: 400, offset: 30 },
      ),
    ).toBe(0);
  });

  it("项比视口还宽时贴左缘，保证标签起始处可读", () => {
    expect(
      scrollOffsetToReveal(
        { x: 100, width: 300 },
        { viewportWidth: VIEWPORT, contentWidth: 600, offset: 0 },
      ),
    ).toBe(84);
  });
});

describe("orderedMetrics", () => {
  it("按渲染顺序排好，没量到的位置留 null 占位（下标不能被压缩）", () => {
    expect(orderedMetrics({ trending: LAYOUTS.trending, sports: LAYOUTS.sports }, KEYS)).toEqual([
      { x: 0, width: 60 },
      null,
      { x: 170, width: 55 },
    ]);
  });
});

describe("sameOrderedMetrics", () => {
  it("长度、缺测量位置与几何全同才算等价", () => {
    expect(sameOrderedMetrics([{ x: 0, width: 60 }, null], [{ x: 0, width: 60 }, null])).toBe(true);
    expect(sameOrderedMetrics([{ x: 0, width: 60 }], [{ x: 0, width: 61 }])).toBe(false);
    expect(sameOrderedMetrics([{ x: 0, width: 60 }], [null])).toBe(false);
    expect(sameOrderedMetrics([null], [null, null])).toBe(false);
  });
});

describe("indicatorAtPosition", () => {
  const METRICS = [LAYOUTS.trending, LAYOUTS.politics, LAYOUTS.sports];

  it("整数位就是该项本身", () => {
    expect(indicatorAtPosition(METRICS, 1)).toEqual({ x: 80, width: 70 });
  });

  it("横滑到两 tab 中间时，x 与宽度都插在两项之间", () => {
    expect(indicatorAtPosition(METRICS, 0.5)).toEqual({ x: 40, width: 65 });
    expect(indicatorAtPosition(METRICS, 1.25)).toEqual({ x: 102.5, width: 66.25 });
  });

  it("越界（回弹过冲）钳到端项，不会滑出 tab 行", () => {
    expect(indicatorAtPosition(METRICS, -0.4)).toEqual({ x: 0, width: 60 });
    expect(indicatorAtPosition(METRICS, 2.7)).toEqual({ x: 170, width: 55 });
  });

  it("相邻项还没量到时退回量到的那一项，都没量到才返回 null", () => {
    expect(indicatorAtPosition([LAYOUTS.trending, null], 0.5)).toEqual({ x: 0, width: 60 });
    expect(indicatorAtPosition([null, LAYOUTS.politics], 0.5)).toEqual({ x: 80, width: 70 });
    expect(indicatorAtPosition([null, null], 0.5)).toBeNull();
    expect(indicatorAtPosition([], 0)).toBeNull();
  });
});
