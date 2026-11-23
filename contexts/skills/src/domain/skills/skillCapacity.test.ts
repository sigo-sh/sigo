import { describe, expect, it } from "vitest";

import { skillContentChars, skillImportCapacity } from "./skillCapacity";

const USAGE = { count: 99, countLimit: 100, contentChars: 4_999_990, contentCharsLimit: 5_000_000 };

describe("skillImportCapacity（导入预览的容量占用，SIGLA-2487）", () => {
  it("按码点算正文 + 参考资料", () => {
    expect(
      skillContentChars({
        body: "😀ab",
        references: [{ path: "references/a.md", content: "中文" }],
      }),
    ).toBe(5);
  });

  it("新建：数量 +1、当前内容加上这份；超了给超出量", () => {
    expect(
      skillImportCapacity({
        draft: { body: "x".repeat(20), references: [] },
        usage: USAGE,
        replacedChars: null,
      }),
    ).toEqual({
      skill: { used: 20, limit: 200_000, over: 0 },
      count: { used: 100, limit: 100, over: 0 },
      contentChars: { used: 5_000_010, limit: 5_000_000, over: 10 },
    });
  });

  it("覆盖同名：数量不变、当前内容换掉被覆盖的那份", () => {
    expect(
      skillImportCapacity({
        draft: { body: "x".repeat(20), references: [] },
        usage: { ...USAGE, count: 100 },
        replacedChars: 15,
      }),
    ).toMatchObject({
      count: { used: 100, over: 0 },
      contentChars: { used: 4_999_995, over: 0 },
    });
  });
});
