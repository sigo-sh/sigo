import { describe, expect, it } from "vitest";

import { scriptLines } from "./scriptLines";

describe("scriptLines", () => {
  it("逐行展开，行号从 1 起", () => {
    expect(scriptLines("a\nb")).toEqual([
      { number: 1, text: "a", issues: [] },
      { number: 2, text: "b", issues: [] },
    ]);
  });

  it("问题挂到所在行，同一行按列号排", () => {
    const lines = scriptLines("x\ny", [
      { line: 2, column: 9, message: "second" },
      { line: 2, column: 3, message: "first" },
    ]);
    expect(lines[0]?.issues).toEqual([]);
    expect(lines[1]?.issues.map((issue) => issue.message)).toEqual(["first", "second"]);
  });

  it("行号越界的问题挂到最近的一行", () => {
    const lines = scriptLines("x\ny", [
      { line: 9, column: 1, message: "eof" },
      { line: 0, column: 1, message: "before" },
    ]);
    expect(lines[0]?.issues.map((issue) => issue.message)).toEqual(["before"]);
    expect(lines[1]?.issues.map((issue) => issue.message)).toEqual(["eof"]);
  });

  it("去掉 CRLF 的回车", () => {
    expect(scriptLines("a\r\nb").map((line) => line.text)).toEqual(["a", "b"]);
  });
});
