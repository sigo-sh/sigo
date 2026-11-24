import { describe, expect, it } from "vitest";

import {
  hitTestPlotX,
  nearestPointIndexByX,
  NO_HIT,
  scrubValueAt,
  stackReadoutY,
  stackReadoutYByAnchor,
} from "./chartScrubMath.ts";

const points = [{ x: 0 }, { x: 30 }, { x: 60 }, { x: 90 }];

describe("nearestPointIndexByX", () => {
  it("落在点上取该点，中间取更近；正中间取靠前", () => {
    expect(nearestPointIndexByX(points, 30)).toBe(1);
    expect(nearestPointIndexByX(points, 44)).toBe(1);
    expect(nearestPointIndexByX(points, 46)).toBe(2);
    expect(nearestPointIndexByX(points, 45)).toBe(1);
  });

  it("空点集 → NO_HIT；越界取端点", () => {
    expect(nearestPointIndexByX([], 50)).toBe(NO_HIT);
    expect(nearestPointIndexByX(points, -100)).toBe(0);
    expect(nearestPointIndexByX(points, 200)).toBe(3);
  });
});

describe("hitTestPlotX", () => {
  it("先把 x 钳进绘图区再命中", () => {
    expect(hitTestPlotX(points, { width: 60 }, -10)).toBe(0);
    expect(hitTestPlotX(points, { width: 60 }, 500)).toBe(2);
    expect(hitTestPlotX(points, { width: 60 }, 30)).toBe(1);
  });
});

describe("stackReadoutY", () => {
  it("按 y 升序下压到至少相隔 minGap，结果与入参同序", () => {
    expect(stackReadoutY([10, 11, 50], 8, { top: 0, bottom: 100 })).toEqual([10, 18, 50]);
  });

  it("压到底边外整摞上移，但不越过顶边", () => {
    const placed = stackReadoutY([80, 82], 10, { top: 0, bottom: 85 });
    expect(placed).toEqual([75, 85]);
  });

  it("按锚点横切后再切回按线组织", () => {
    const result = stackReadoutYByAnchor(
      [
        [10, 20],
        [11, 21],
      ],
      2,
      8,
      { top: 0, bottom: 100 },
    );
    expect(result).toEqual([
      [10, 20],
      [18, 28],
    ]);
  });
});

describe("scrubValueAt", () => {
  it("NO_HIT → undefined，其余按索引取", () => {
    expect(scrubValueAt(["a", "b"], NO_HIT)).toBeUndefined();
    expect(scrubValueAt(["a", "b"], 1)).toBe("b");
  });
});
