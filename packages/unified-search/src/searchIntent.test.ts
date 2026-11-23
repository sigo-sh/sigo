import { describe, expect, it } from "vitest";

import { marketOnlyIntent, parseSearchIntent, traderSearchQueryOf } from "./searchIntent";

const ADDRESS = "0x5117c0a3b4e9d2f1a7c6b5e4d3c2b1a09f8eec09";

describe("parseSearchIntent", () => {
  const cases: ReadonlyArray<{ input: string; expected: ReturnType<typeof parseSearchIntent> }> = [
    { input: "", expected: { kind: "empty" } },
    { input: "   ", expected: { kind: "empty" } },
    { input: "hy", expected: { kind: "text", query: "hy" } },
    { input: "  hy  ", expected: { kind: "text", query: "hy" } },
    { input: "@hy", expected: { kind: "users", query: "hy" } },
    { input: "  @Hy  ", expected: { kind: "users", query: "Hy" } },
    { input: "@", expected: { kind: "users", query: "" } },
    { input: " @  ", expected: { kind: "users", query: "" } },
    { input: "@hyena capital", expected: { kind: "users", query: "hyena capital" } },
    { input: ADDRESS, expected: { kind: "address", address: ADDRESS } },
    {
      input: `  ${ADDRESS.toUpperCase()}  `,
      expected: { kind: "address", address: ADDRESS },
    },
    // 地址片段 / 位数不对 / 内部空格：都按普通文本，不当地址。
    { input: "0x9893", expected: { kind: "text", query: "0x9893" } },
    {
      input: ADDRESS.slice(0, -1),
      expected: { kind: "text", query: ADDRESS.slice(0, -1) },
    },
    { input: `${ADDRESS}0`, expected: { kind: "text", query: `${ADDRESS}0` } },
    { input: `${ADDRESS} `, expected: { kind: "address", address: ADDRESS } },
    {
      input: `${ADDRESS.slice(0, 20)} ${ADDRESS.slice(20)}`,
      expected: { kind: "text", query: `${ADDRESS.slice(0, 20)} ${ADDRESS.slice(20)}` },
    },
    {
      input: "0xzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz",
      expected: { kind: "text", query: "0xzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz" },
    },
  ];

  it.each(cases)("$input → $expected.kind", ({ input, expected }) => {
    expect(parseSearchIntent(input)).toEqual(expected);
  });
});

describe("marketOnlyIntent", () => {
  it("选币 sheet 不解释 @ / 地址，只按普通文本搜市场", () => {
    expect(marketOnlyIntent("")).toEqual({ kind: "empty" });
    expect(marketOnlyIntent("  ")).toEqual({ kind: "empty" });
    expect(marketOnlyIntent("@hy")).toEqual({ kind: "text", query: "@hy" });
    expect(marketOnlyIntent(` ${ADDRESS} `)).toEqual({ kind: "text", query: ADDRESS });
  });
});

describe("traderSearchQueryOf", () => {
  it("空输入与 `@` 后为空不发请求", () => {
    expect(traderSearchQueryOf({ kind: "empty" })).toBeNull();
    expect(traderSearchQueryOf({ kind: "users", query: "  " })).toBeNull();
  });

  it("文本 / @ / 地址都换成 server 只认的查询串", () => {
    expect(traderSearchQueryOf({ kind: "text", query: " hy " })).toBe("hy");
    expect(traderSearchQueryOf({ kind: "users", query: " hy " })).toBe("hy");
    expect(traderSearchQueryOf({ kind: "address", address: ADDRESS })).toBe(ADDRESS);
  });
});
