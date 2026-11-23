import { describe, expect, it } from "vitest";

import { dmModerationDisplayOf } from "./dmModerationView";

describe("私信处置的显示态（相对观看者，review A7）", () => {
  const item = (moderation: "visible" | "held" | "removed" | undefined, unsent = false) => ({
    moderation,
    senderId: "author",
    unsent,
  });

  it("删除对双方都是墓碑", () => {
    expect(dmModerationDisplayOf(item("removed", true), "author")).toBe("removed");
    expect(dmModerationDisplayOf(item("removed", true), "peer")).toBe("removed");
  });

  it("待审：对方见占位，作者见原文 + Under review，作者撤回后不再标", () => {
    expect(dmModerationDisplayOf(item("held"), "peer")).toBe("heldPlaceholder");
    expect(dmModerationDisplayOf(item("held"), "author")).toBe("heldMine");
    expect(dmModerationDisplayOf(item("held", true), "author")).toBe("visible");
  });

  it("无处置照常", () => {
    expect(dmModerationDisplayOf(item(undefined), "peer")).toBe("visible");
    expect(dmModerationDisplayOf(item("visible"), "author")).toBe("visible");
  });
});
