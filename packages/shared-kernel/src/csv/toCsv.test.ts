// @vitest-environment node
import { describe, expect, it } from "vitest";

import { toCsv } from "./toCsv";

describe("toCsv", () => {
  it("表头在首行，逗号 / 引号 / 换行字段按 RFC 4180 转义", () => {
    expect(
      toCsv(
        ["a", "b"],
        [
          ["x,y", 'say "hi"'],
          ["line\nbreak", "plain"],
        ],
      ),
    ).toBe('a,b\n"x,y","say ""hi"""\n"line\nbreak",plain');
  });
});
