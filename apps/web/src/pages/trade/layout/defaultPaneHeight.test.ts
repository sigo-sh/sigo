import { describe, expect, it } from "vitest";

import { ORDER_BOOK_PANEL_MIN_HEIGHT } from "@sigla/widgets";

import { getDefaultPaneHeight } from "./defaultPaneHeight";

describe("getDefaultPaneHeight", () => {
  it(">= 900 取盘口舒适高度", () => {
    expect(getDefaultPaneHeight(900)).toBe(ORDER_BOOK_PANEL_MIN_HEIGHT);
    expect(getDefaultPaneHeight(1200)).toBe(ORDER_BOOK_PANEL_MIN_HEIGHT);
  });

  it("< 900 随窗口收缩（vh - 340），下限 400、上限舒适高度", () => {
    expect(getDefaultPaneHeight(800)).toBe(460);
    expect(getDefaultPaneHeight(700)).toBe(400);
    expect(getDefaultPaneHeight(899)).toBe(Math.min(ORDER_BOOK_PANEL_MIN_HEIGHT, 559));
  });
});
