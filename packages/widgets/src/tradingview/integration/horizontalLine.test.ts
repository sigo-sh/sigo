import { describe, expect, it, vi } from "vitest";

import type { IChartingLibraryWidget } from "@sigla/charting-library";

import { drawHorizontalLine } from "./horizontalLine";

describe("drawHorizontalLine", () => {
  it("应用发起的瞬时水平线不进入用户图表持久化", () => {
    const createShape = vi.fn();
    const widget = {
      activeChart: () => ({ createShape }),
    } as unknown as IChartingLibraryWidget;

    drawHorizontalLine(widget, { id: 1, time: 1_700_000_000, price: "64000" });

    expect(createShape).toHaveBeenCalledExactlyOnceWith(
      { time: 1_700_000_000, price: 64_000 },
      expect.objectContaining({ shape: "horizontal_line", disableSave: true }),
    );
  });
});
