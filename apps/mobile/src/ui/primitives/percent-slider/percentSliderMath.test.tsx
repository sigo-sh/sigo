// PercentSlider 交互数学：纯函数、与渲染解耦。
// 文件名带 .tsx 是为了进入 mobile 的 Vitest include（src/**/*.test.tsx）；内容无 JSX。
import { describe, expect, it } from "vitest";

import {
  clampPercent,
  notchInBand,
  PERCENT_NOTCHES,
  positionToPercent,
  snapToNotch,
} from "./percentSliderMath.ts";

describe("positionToPercent — px → 百分比", () => {
  // 轨道：width=200，gestureX 相对轨道左缘（原点 0）→ 每 2px = 1%。
  it("轨道左端 → 0", () => {
    expect(positionToPercent(0, 200)).toBe(0);
  });

  it("轨道右端 → 100", () => {
    expect(positionToPercent(200, 200)).toBe(100);
  });

  it("轨道中点 → 50", () => {
    expect(positionToPercent(100, 200)).toBe(50);
  });

  it("越左边界（gestureX < 0）→ 钳到 0", () => {
    expect(positionToPercent(-30, 200)).toBe(0);
  });

  it("越右边界（gestureX > width）→ 钳到 100", () => {
    expect(positionToPercent(260, 200)).toBe(100);
  });

  it("四舍五入到整数", () => {
    // (3/200)*100 = 1.5 → round → 2
    expect(positionToPercent(3, 200)).toBe(2);
  });

  it("trackWidth <= 0 防御 → 0（避免除零 NaN）", () => {
    expect(positionToPercent(50, 0)).toBe(0);
    expect(positionToPercent(50, -10)).toBe(0);
  });
});

describe("snapToNotch — 档位吸附", () => {
  it("阈值内吸附到最近档位", () => {
    expect(snapToNotch(23)).toBe(25);
    expect(snapToNotch(52)).toBe(50);
    expect(snapToNotch(2)).toBe(0);
    expect(snapToNotch(97)).toBe(100);
  });

  it("阈值外不吸附（保留原值）", () => {
    // 默认阈值 6：40 距最近档(25/50)均 >6 → 不动
    expect(snapToNotch(40)).toBe(40);
  });

  it("恰好落在档位上 → 不变", () => {
    for (const n of PERCENT_NOTCHES) {
      expect(snapToNotch(n)).toBe(n);
    }
  });

  it("可自定义阈值", () => {
    expect(snapToNotch(40, PERCENT_NOTCHES, 12)).toBe(50);
    expect(snapToNotch(40, PERCENT_NOTCHES, 3)).toBe(40);
  });
});

describe("clampPercent — 严格越界守卫", () => {
  it("区间内返回完全相同的值（=== 全等）", () => {
    for (const v of [0, 1, 25, 50, 99, 100]) {
      expect(clampPercent(v)).toBe(v);
    }
  });

  it("严格越界才返回新值", () => {
    expect(clampPercent(-0.0001)).toBe(0);
    expect(clampPercent(100.0001)).toBe(100);
    expect(clampPercent(0)).toBe(0);
    expect(clampPercent(100)).toBe(100);
  });
});

describe("notchInBand — 跨档去重判据", () => {
  it("恰好落在预设档上 → 返回该档", () => {
    for (const notch of PERCENT_NOTCHES) {
      expect(notchInBand(notch)).toBe(notch);
    }
  });

  it("阈值带内（≤6）→ 返回最近档", () => {
    expect(notchInBand(23)).toBe(25);
    expect(notchInBand(52)).toBe(50);
    expect(notchInBand(2)).toBe(0);
    expect(notchInBand(97)).toBe(100);
  });

  it("档间连续区（>6）→ null", () => {
    expect(notchInBand(7)).toBeNull();
    expect(notchInBand(13)).toBeNull();
    expect(notchInBand(60)).toBeNull();
  });
});
