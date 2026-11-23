import { describe, expect, it } from "vitest";

import { resolveQuickOrderPointAnchorY, resolveQuickOrderToolbarAnchor } from "./quickOrderToolbar";

describe("resolveQuickOrderToolbarAnchor", () => {
  it("把 iframe 内按钮坐标换算为宿主 viewport 锚点", () => {
    expect(
      resolveQuickOrderToolbarAnchor({ left: 320, top: 180 }, { right: 712, bottom: 38 }),
    ).toEqual({ left: 1032, top: 218 });
  });

  it("保留 PlusClick 在 iframe viewport 内的 Y 坐标", () => {
    expect(resolveQuickOrderPointAnchorY(236)).toBe(236);
  });
});
