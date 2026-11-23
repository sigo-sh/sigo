import { describe, expect, it } from "vitest";

import { mergeOpsLogPage, normalizeOpsLogInstant, parseOpsLogCursor } from "./opsLog";

describe("运营日志时间窗与游标", () => {
  it("时间窗边界规范成存储格式：无毫秒的整秒边界不漏行（review A14）", () => {
    expect(normalizeOpsLogInstant("2026-11-13T00:00:00Z")).toBe("2026-11-13T00:00:00.000Z");
    expect(normalizeOpsLogInstant("2026-11-13T08:00:00+08:00")).toBe("2026-11-13T00:00:00.000Z");
    expect(normalizeOpsLogInstant("not a date")).toBeNull();
  });

  it("游标按最后一个 `|` 切", () => {
    expect(parseOpsLogCursor("2026-11-13T00:00:00.000Z|a|b")).toEqual({
      createdAt: "2026-11-13T00:00:00.000Z|a",
      id: "b",
    });
    expect(parseOpsLogCursor("broken")).toBeNull();
  });

  it("两个来源按 (createdAt, id) 倒序归并成一页，超出或来源还有更多给游标", () => {
    const key = (item: { at: string; id: string }) => ({ createdAt: item.at, id: item.id });
    const page = mergeOpsLogPage(
      [
        [
          { at: "2026-11-13T03:00:00.000Z", id: "o1" },
          { at: "2026-11-13T01:00:00.000Z", id: "o2" },
        ],
        [{ at: "2026-11-13T02:00:00.000Z", id: "g1" }],
      ],
      key,
      2,
      false,
    );
    expect(page.items.map((item) => item.id)).toEqual(["o1", "g1"]);
    expect(page.nextBefore).toBe("2026-11-13T02:00:00.000Z|g1");
    expect(mergeOpsLogPage([[{ at: "x", id: "1" }]], key, 5, false).nextBefore).toBeNull();
  });
});
