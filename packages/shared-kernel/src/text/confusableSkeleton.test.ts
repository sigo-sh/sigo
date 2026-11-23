import { describe, expect, it } from "vitest";

import { confusableSkeleton } from "./confusableSkeleton";

describe("confusableSkeleton", () => {
  it.each([
    ["全角字母 NFKC", "ＳＩＧ１Ａ", "sigla"],
    ["大写", "OFFICIAL", "official"],
    ["零宽字符", "see\u200bd", "seed"],
    ["零宽连接符", "see\u200dd", "seed"],
    ["西里尔同形字", "ѕееd", "seed"],
    ["希腊同形字", "αdmin", "admin"],
    ["数字形似", "0fficial", "official"],
    ["符号形似", "$upport", "support"],
  ])("%s → %s", (_label, input, expected) => {
    expect(confusableSkeleton(input)).toBe(expected);
  });
});
