import { describe, expect, it } from "vitest";

import { resolveMarketPanelLayout } from "./useEffectiveMarketPanelLayout";

describe("resolveMarketPanelLayout", () => {
  it("< 1440 恒为 tab 并标记 narrow（1280 最小窗口）", () => {
    expect(resolveMarketPanelLayout("stacked", 1280)).toEqual({ layout: "tab", isNarrow: true });
    expect(resolveMarketPanelLayout("large", 1439)).toEqual({ layout: "tab", isNarrow: true });
  });

  it(">= 1440 沿用用户存储的版式", () => {
    expect(resolveMarketPanelLayout("stacked", 1440)).toEqual({
      layout: "stacked",
      isNarrow: false,
    });
    expect(resolveMarketPanelLayout("large", 1920)).toEqual({ layout: "large", isNarrow: false });
  });
});
