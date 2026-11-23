import { describe, expect, it } from "vitest";

import { groupCashtagsOfEntities, normalizeGroupCashtags } from "./cashtags";
import { GROUP_CASHTAG_ENTITY_LIMIT } from "./value-objects/groupProtocol";

describe("normalizeGroupCashtags", () => {
  const body = "$BTC up, $PURR/USDC down";

  it("缺省 / 空数组 → 空", () => {
    expect(normalizeGroupCashtags(body, undefined)).toEqual({ ok: true, cashtags: [] });
    expect(normalizeGroupCashtags(body, null)).toEqual({ ok: true, cashtags: [] });
    expect(normalizeGroupCashtags(body, [])).toEqual({ ok: true, cashtags: [] });
  });

  it("合法区间按起点排序原样保留（含 spot 定位串）", () => {
    expect(
      normalizeGroupCashtags(body, [
        { kind: "cashtag", start: 9, end: 19, symbol: "PURR/USDC" },
        { kind: "cashtag", start: 0, end: 4, symbol: "BTC" },
      ]),
    ).toEqual({
      ok: true,
      cashtags: [
        { kind: "cashtag", start: 0, end: 4, symbol: "BTC" },
        { kind: "cashtag", start: 9, end: 19, symbol: "PURR/USDC" },
      ],
    });
  });

  it.each([
    ["不是数组", "x"],
    ["越界", [{ kind: "cashtag", start: 0, end: 99, symbol: "BTC" }]],
    ["空区间", [{ kind: "cashtag", start: 0, end: 0, symbol: "BTC" }]],
    ["不以 $ 起头", [{ kind: "cashtag", start: 1, end: 5, symbol: "BTC" }]],
    ["符号与正文不一致", [{ kind: "cashtag", start: 0, end: 4, symbol: "ETH" }]],
    ["符号不合语法", [{ kind: "cashtag", start: 0, end: 4, symbol: "B TC" }]],
    ["未知种类", [{ kind: "mention", start: 0, end: 4, symbol: "BTC" }]],
    ["非整数下标", [{ kind: "cashtag", start: 0.5, end: 4, symbol: "BTC" }]],
    [
      "区间重叠",
      [
        { kind: "cashtag", start: 0, end: 5, symbol: "BTC/U" },
        { kind: "cashtag", start: 4, end: 8, symbol: "USDC" },
      ],
    ],
  ])("%s → BAD_REQUEST", (_, raw) => {
    expect(normalizeGroupCashtags(body, raw)).toEqual({ ok: false, error: "BAD_REQUEST" });
  });

  it("超过协议上限 → BAD_REQUEST", () => {
    const text = "$BTC ".repeat(GROUP_CASHTAG_ENTITY_LIMIT + 1);
    const raw = Array.from({ length: GROUP_CASHTAG_ENTITY_LIMIT + 1 }, (_, index) => ({
      kind: "cashtag",
      start: index * 5,
      end: index * 5 + 4,
      symbol: "BTC",
    }));
    expect(normalizeGroupCashtags(text, raw)).toEqual({ ok: false, error: "BAD_REQUEST" });
  });
});

describe("groupCashtagsOfEntities", () => {
  it("kernel cashtag → 群 wire；mention / link / skill 丢弃", () => {
    expect(
      groupCashtagsOfEntities([
        { kind: "mention", start: 0, end: 4, target: { kind: "user", id: "u" } },
        { kind: "cashtag", start: 5, end: 9, symbol: "BTC" },
        { kind: "link", start: 10, end: 23, href: "https://x.io/a" },
        { kind: "skill", start: 24, end: 30, skillId: "s" },
      ]),
    ).toEqual([{ kind: "cashtag", start: 5, end: 9, symbol: "BTC" }]);
  });
});
