import { describe, expect, it } from "vitest";

import { sourceDiff } from "./sourceDiff";

// 两个版本源码的逐行对比（SIGLA-1881 web 代码弹窗的 diff）：哪些行删了 / 加了 / 没变（带新旧行号），改动外的长段未改行折叠，
// 只留改动前后各 `context` 行；外加增删计数。

describe("sourceDiff", () => {
  it("改了中间一行：删旧行在前、加新行在后，前后未改行带新旧行号", () => {
    expect(sourceDiff("a\nb\nc", "a\nB\nc")).toEqual({
      added: 1,
      removed: 1,
      blocks: [
        {
          kind: "lines",
          lines: [
            { kind: "same", oldNumber: 1, newNumber: 1, text: "a" },
            { kind: "removed", oldNumber: 2, text: "b" },
            { kind: "added", newNumber: 2, text: "B" },
            { kind: "same", oldNumber: 3, newNumber: 3, text: "c" },
          ],
        },
      ],
    });
  });

  it("改动外的长段未改行折叠，只留改动前后各 3 行", () => {
    const base = Array.from({ length: 10 }, (_, index) => `l${index + 1}`);
    const target = base.map((line) => (line === "l9" ? "X" : line));
    const same = (n: number) => ({ kind: "same", oldNumber: n, newNumber: n, text: `l${n}` });
    expect(sourceDiff(base.join("\n"), target.join("\n"))).toEqual({
      added: 1,
      removed: 1,
      blocks: [
        { kind: "fold", lines: [1, 2, 3, 4, 5].map(same) },
        {
          kind: "lines",
          lines: [
            same(6),
            same(7),
            same(8),
            { kind: "removed", oldNumber: 9, text: "l9" },
            { kind: "added", newNumber: 9, text: "X" },
            same(10),
          ],
        },
      ],
    });
  });

  it("两段改动之间隔得远：中间折叠；离得近（≤ 6 行）不折", () => {
    const base = Array.from({ length: 20 }, (_, index) => `l${index + 1}`);
    const far = base.map((line) => (line === "l2" ? "A" : line === "l19" ? "B" : line));
    const farKinds = sourceDiff(base.join("\n"), far.join("\n")).blocks.map((block) => block.kind);
    expect(farKinds).toEqual(["lines", "fold", "lines"]);
    const near = base.map((line) => (line === "l2" ? "A" : line === "l9" ? "B" : line));
    const nearBlocks = sourceDiff(base.join("\n"), near.join("\n")).blocks;
    expect(nearBlocks.map((block) => block.kind)).toEqual(["lines", "fold"]);
    expect(nearBlocks[0]?.lines.filter((line) => line.kind === "same")).toHaveLength(10);
  });

  it("两版一样：整段折叠，没有增删", () => {
    const diff = sourceDiff("a\nb", "a\nb");
    expect(diff.added).toBe(0);
    expect(diff.removed).toBe(0);
    expect(diff.blocks.map((block) => block.kind)).toEqual(["fold"]);
  });
});
