import { afterEach, describe, expect, test } from "vitest";

import { cellPixels, hexToRgb, mountForTest, nextFrame, TEST_THEME } from "./testing/fixture.ts";
import type { Mounted } from "./testing/fixture.ts";

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.cleanup();
  mounted = undefined;
});

/** 光标格中心像素是光标色（实心）还是背景色（空心）。 */
function cursorCenter(m: Mounted): "solid" | "hollow" | "other" {
  const { width, height } = m.view.cellSize;
  const canvas = m.host.querySelector("canvas");
  if (!canvas) throw new Error("视图里没有 canvas");
  const scale = canvas.width / canvas.getBoundingClientRect().width;
  const columns = Math.max(1, Math.floor(width * scale));
  const rows = Math.max(1, Math.floor(height * scale));
  const pixel = cellPixels(m.host, m.view, 0, 0)[
    Math.floor(rows / 2) * columns + Math.floor(columns / 2)
  ];
  if (!pixel) throw new Error("取不到光标格中心像素");
  const close = (hex: string) => {
    const target = hexToRgb(hex);
    return (
      Math.abs(pixel.r - target.r) + Math.abs(pixel.g - target.g) + Math.abs(pixel.b - target.b) <
      30
    );
  };
  if (close(TEST_THEME.cursor)) return "solid";
  if (close(TEST_THEME.background)) return "hollow";
  return "other";
}

/** 光标格边缘有没有光标色（空心框要画出轮廓）。 */
function cursorHasOutline(m: Mounted): boolean {
  const target = hexToRgb(TEST_THEME.cursor);
  const pixels = cellPixels(m.host, m.view, 0, 0);
  return pixels.some(
    (pixel) =>
      Math.abs(pixel.r - target.r) + Math.abs(pixel.g - target.g) + Math.abs(pixel.b - target.b) <
      30,
  );
}

describe("光标随焦点", () => {
  test("未聚焦时块光标画成空心框，聚焦后实心，失焦再变回空心", async () => {
    mounted = await mountForTest();
    await nextFrame();
    expect(mounted.view.hasFocus()).toBe(false);
    expect(cursorCenter(mounted)).toBe("hollow");
    expect(cursorHasOutline(mounted)).toBe(true);

    mounted.view.focus();
    await nextFrame();
    expect(cursorCenter(mounted)).toBe("solid");

    mounted.view.blur();
    await nextFrame();
    expect(cursorCenter(mounted)).toBe("hollow");
    expect(cursorHasOutline(mounted)).toBe(true);
  });
});
