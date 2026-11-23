import { describe, expect, it } from "vitest";

import {
  leverageFromSliderPercent,
  leverageSliderPercent,
  roeFromSliderPercent,
  roeSliderPercent,
} from "./sliderPercent";

describe("杠杆滑块", () => {
  it("1x 在 0%，最大杠杆在 100%，max ≤ 1 停在 0", () => {
    expect(leverageSliderPercent(1, 50)).toBe(0);
    expect(leverageSliderPercent(50, 50)).toBe(100);
    expect(leverageSliderPercent(1, 1)).toBe(0);
  });

  it("百分比折回整数杠杆并钳在 [1, max]", () => {
    expect(leverageFromSliderPercent(0, 50)).toBe(1);
    expect(leverageFromSliderPercent(100, 50)).toBe(50);
    expect(leverageFromSliderPercent(150, 50)).toBe(50);
    expect(leverageFromSliderPercent(-5, 50)).toBe(1);
  });
});

describe("TP/SL ROE 滑块", () => {
  it("整数 ROE ↔ 滑块百分比互转，max 无效停在 0", () => {
    expect(roeSliderPercent(50, 200)).toBe(25);
    expect(roeSliderPercent(300, 200)).toBe(100);
    expect(roeSliderPercent(10, 0)).toBe(0);
    expect(roeFromSliderPercent(25, 200)).toBe("50");
    expect(roeFromSliderPercent(33.3, 100)).toBe("33");
  });
});
