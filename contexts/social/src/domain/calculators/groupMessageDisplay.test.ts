import { describe, expect, it } from "vitest";

import { groupMessageTombstoneOf, groupPinPreviewOf } from "./groupMessageDisplay";

describe("群消息墓碑（照 `*-group-states` 稿）", () => {
  it("作者删除 = deleted；staff 处置删除 = removed；没删 = null", () => {
    expect(groupMessageTombstoneOf({ unsent: true, moderation: "visible" })).toBe("deleted");
    expect(groupMessageTombstoneOf({ unsent: true })).toBe("deleted");
    expect(groupMessageTombstoneOf({ unsent: true, moderation: "removed" })).toBe("removed");
    expect(groupMessageTombstoneOf({ unsent: false, moderation: "held" })).toBeNull();
  });
});

describe("置顶预览（照 `*-group-pins` 稿，SIGLA-2294 遗留）", () => {
  const pin = { body: "gm", deleted: false, imageCount: 0 };
  it("原消息已删 → deleted（不显示快照）", () => {
    expect(groupPinPreviewOf({ ...pin, deleted: true })).toEqual({ kind: "deleted" });
  });
  it("纯图片 → photo 占位（带张数）；有正文按正文", () => {
    expect(groupPinPreviewOf({ body: null, deleted: false, imageCount: 2 })).toEqual({
      kind: "photo",
      count: 2,
    });
    expect(groupPinPreviewOf({ body: "chart", deleted: false, imageCount: 1 })).toEqual({
      kind: "text",
      text: "chart",
    });
  });
  it("没有正文也没有图（附件已释放 / 旧服务端）→ deleted 占位", () => {
    expect(groupPinPreviewOf({ body: null })).toEqual({ kind: "deleted" });
  });
});
