import { describe, expect, it } from "vitest";

import { diffSkillVersions, unifiedLineDiff } from "./skillDiff";

const base = {
  title: "Morning Brief",
  description: "Write the brief.",
  body: "1. Read prices.\n2. List bullets.\n3. Sign off.",
  references: [{ path: "references/notes.md", content: "a\nb" }],
};

describe("unifiedLineDiff", () => {
  it("相同文本没有 hunk", () => {
    expect(unifiedLineDiff("a\nb", "a\nb")).toEqual([]);
  });

  it("改一行：删旧加新，前后各留上下文", () => {
    const hunks = unifiedLineDiff("1\n2\n3\n4\n5", "1\n2\nX\n4\n5", 1);
    expect(hunks).toEqual([
      {
        oldStart: 2,
        newStart: 2,
        lines: [
          { kind: "context", text: "2" },
          { kind: "removed", text: "3" },
          { kind: "added", text: "X" },
          { kind: "context", text: "4" },
        ],
      },
    ]);
  });

  it("相距远的两处改动拆成两个 hunk", () => {
    const old = Array.from({ length: 20 }, (_, i) => `line ${String(i + 1)}`).join("\n");
    const next = old.replace("line 2\n", "line two\n").replace("line 19", "line nineteen");
    const hunks = unifiedLineDiff(old, next, 3);
    expect(hunks).toHaveLength(2);
    expect(hunks[0]!.oldStart).toBe(1);
    expect(hunks[1]!.lines.filter((line) => line.kind !== "context")).toEqual([
      { kind: "removed", text: "line 19" },
      { kind: "added", text: "line nineteen" },
    ]);
  });

  it("从空到有：全是新增（空文本算零行）", () => {
    expect(unifiedLineDiff("", "a\nb")).toEqual([
      {
        oldStart: 0,
        newStart: 1,
        lines: [
          { kind: "added", text: "a" },
          { kind: "added", text: "b" },
        ],
      },
    ]);
  });

  it("同一段改动里先列删除再列新增", () => {
    const [hunk] = unifiedLineDiff("a\nb\nc", "x\ny\nc", 0);
    expect(hunk!.lines.map((line) => line.kind)).toEqual(["removed", "removed", "added", "added"]);
  });
});

describe("diffSkillVersions", () => {
  it("只列变了的字段：Title / Description / Body / 每个参考文件", () => {
    const next = {
      ...base,
      title: null,
      body: base.body.replace("Sign off", "End"),
      references: [{ path: "references/data.csv", content: "x" }],
    };
    const fields = diffSkillVersions(base, next);
    expect(fields.map((field) => [field.field, field.path])).toEqual([
      ["title", null],
      ["body", null],
      ["reference", "references/data.csv"],
      ["reference", "references/notes.md"],
    ]);
    const removedRef = fields.find((field) => field.path === "references/notes.md")!;
    expect(removedRef.change).toBe("removed");
    expect(fields.find((field) => field.path === "references/data.csv")!.change).toBe("added");
  });

  it("两版相同 → 空", () => {
    expect(diffSkillVersions(base, base)).toEqual([]);
  });
});
