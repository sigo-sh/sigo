import { describe, expect, test } from "vitest";

import { viewportSize, type CellMetrics } from "./terminal-viewport.ts";

// 模拟原生一侧的最坏情况（iOS 模拟器实测 55×35 → 34 行）：RN 把尺寸吸附到物理像素，
// 恰好半个像素时可能向下吸附；结果以 float32 存储，Ghostty 再按物理像素向下截断算行列。
function nativeGrid(size: { width: number; height: number }, cell: CellMetrics) {
  const scale = 1 / cell.pixel;
  const snap = (points: number) => Math.fround(Math.ceil(points * scale - 0.5) / scale);
  const pixels = (points: number) => Math.floor(snap(points) * scale);
  const cellWidthPx = Math.round(cell.cellWidth * scale);
  const cellHeightPx = Math.round(cell.cellHeight * scale);
  return {
    cols: Math.floor(pixels(size.width) / cellWidthPx),
    rows: Math.floor(pixels(size.height) / cellHeightPx),
  };
}

const devices: [string, CellMetrics][] = [
  ["@3x（iPhone）", { cellWidth: 8, cellHeight: 53 / 3, pixel: 1 / 3 }],
  ["@2x", { cellWidth: 7.5, cellHeight: 17.5, pixel: 1 / 2 }],
  ["Android 2.625x", { cellWidth: 21 / 2.625, cellHeight: 46 / 2.625, pixel: 1 / 2.625 }],
];

describe("终端视口尺寸", () => {
  test.each(devices)("%s：吸附到物理像素后原生仍算出请求的行列", (_, cell) => {
    for (let cols = 2; cols <= 220; cols += 1) {
      for (const rows of [1, 5, 24, 34, 35, 39, 40, 120]) {
        expect(nativeGrid(viewportSize({ cols, rows }, cell), cell)).toEqual({ cols, rows });
      }
    }
  });

  test("超出设备渲染范围时拒绝", () => {
    expect(() =>
      viewportSize({ cols: 5000, rows: 5000 }, { cellWidth: 8, cellHeight: 53 / 3, pixel: 1 / 3 }),
    ).toThrow("终端尺寸超出设备的渲染范围。");
  });
});
