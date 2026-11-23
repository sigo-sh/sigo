import { describe, expect, it } from "vitest";

import {
  hitTestPlotX,
  nearestPointIndexByX,
  NO_HIT,
  scrubValueAt,
  stackReadoutY,
  stackReadoutYByAnchor,
  type ScrubPlotBox,
} from "./chartScrubMath";

const box: ScrubPlotBox = { width: 100 };

/** 等距四点（x = 0 / 30 / 60 / 90），覆盖二分的左右两侧与中点。 */
const points = [{ x: 0 }, { x: 30 }, { x: 60 }, { x: 90 }];

describe("nearestPointIndexByX", () => {
  it("落在点上取该点，落在两点之间取更近的那个", () => {
    expect(nearestPointIndexByX(points, 30)).toBe(1);
    expect(nearestPointIndexByX(points, 44)).toBe(1);
    expect(nearestPointIndexByX(points, 46)).toBe(2);
  });

  it("正中间取靠前的那个——与内核 `nearestPricePoint` 的平手规则同向", () => {
    expect(nearestPointIndexByX(points, 45)).toBe(1);
  });

  it("空点集 → NO_HIT（调用方据此不渲十字线，而不是去读 points[-1]）", () => {
    expect(nearestPointIndexByX([], 50)).toBe(NO_HIT);
  });

  it("单点恒命中它自己，不管手指在哪", () => {
    expect(nearestPointIndexByX([{ x: 70 }], 0)).toBe(0);
    expect(nearestPointIndexByX([{ x: 70 }], 70)).toBe(0);
    expect(nearestPointIndexByX([{ x: 70 }], 999)).toBe(0);
  });

  it("点集范围外的 x 落到端点（手指拖过头读端点，不是没有读数）", () => {
    expect(nearestPointIndexByX(points, -500)).toBe(0);
    expect(nearestPointIndexByX(points, 500)).toBe(3);
  });
});

describe("hitTestPlotX", () => {
  it("先把手势 x 钳进绘图区再命中——绘图区外按端点读", () => {
    expect(hitTestPlotX(points, box, -20)).toBe(0);
    expect(hitTestPlotX(points, box, 120)).toBe(3);
  });

  it("绘图区内与直接命中同解", () => {
    expect(hitTestPlotX(points, box, 61)).toBe(nearestPointIndexByX(points, 61));
  });

  it("空点集 / 零宽绘图区都不产出假命中", () => {
    expect(hitTestPlotX([], box, 50)).toBe(NO_HIT);
    expect(hitTestPlotX(points, { width: 0 }, 50)).toBe(0);
  });

  it("多线同 x：各线独立命中，共用 x 时得同一个索引", () => {
    const dense = [{ x: 0 }, { x: 30 }, { x: 60 }, { x: 90 }];
    // 采样更稀的那条线（腿上线晚 / 时间戳差几秒）——同一根手指落在各自最近的点上。
    const sparse = [{ x: 0 }, { x: 90 }];
    expect(hitTestPlotX(dense, box, 58)).toBe(2);
    expect(hitTestPlotX(points, box, 58)).toBe(2);
    expect(hitTestPlotX(sparse, box, 58)).toBe(1);
  });
});

describe("stackReadoutY", () => {
  const limits = { top: 0, bottom: 200 };

  it("互不遮挡时原样返回（贴各自的线，不平白挪位）", () => {
    expect(stackReadoutY([10, 40, 80], 16, limits)).toEqual([10, 40, 80]);
  });

  it("挤在一起时按 y 升序逐个下压，且返回值仍与入参同序（按线索引取）", () => {
    expect(stackReadoutY([50, 44, 46], 16, limits)).toEqual([76, 44, 60]);
  });

  it("整摞压出底边时整体上移，不掉到图外去压时间框档", () => {
    // 三个读数都贴底：下压后到 196/212/228，超底 28 ⇒ 整摞上移 28。
    expect(stackReadoutY([196, 196, 196], 16, limits)).toEqual([168, 184, 200]);
  });

  it("上移不越过顶边（摞比绘图区还高时宁可压住曲线也不出框）", () => {
    expect(stackReadoutY([10, 10, 10], 16, { top: 8, bottom: 20 })).toEqual([8, 24, 40]);
  });

  it("空数组 / 单个读数是恒等", () => {
    expect(stackReadoutY([], 16, limits)).toEqual([]);
    expect(stackReadoutY([33], 16, limits)).toEqual([33]);
  });
});

describe("stackReadoutYByAnchor", () => {
  const limits = { top: 0, bottom: 200 };

  it("逐锚点各避让一次，出参仍按线组织", () => {
    // 两条线 × 两个锚点：锚点 0 上两线分开（10/40 原样），锚点 1 上贴在一起（46/50 ⇒ 靠上的留原位、
    // 另一条下压到 62）——避让只在同一锚点内发生，不串到另一个锚点去。
    expect(
      stackReadoutYByAnchor(
        [
          [10, 50],
          [40, 46],
        ],
        2,
        16,
        limits,
      ),
    ).toEqual([
      [10, 62],
      [40, 46],
    ]);
  });

  it("零锚点（图上没有采样点）→ 每条线都是空数组", () => {
    expect(stackReadoutYByAnchor([[], []], 0, 16, limits)).toEqual([[], []]);
  });
});

describe("scrubValueAt", () => {
  it("NO_HIT → undefined；命中 → 该索引的值", () => {
    expect(scrubValueAt(["a", "b"], NO_HIT)).toBeUndefined();
    expect(scrubValueAt(["a", "b"], 1)).toBe("b");
  });

  it("索引越过数组尾（数据刚换档、索引还是旧的）→ undefined 而不是崩", () => {
    expect(scrubValueAt(["a"], 5)).toBeUndefined();
  });
});
