import { describe, expect, it } from "vitest";

import {
  DM_ENTITY_LIMIT,
  dmChatEntitiesOf,
  dmEntitiesForBody,
  dmEntitiesJsonOf,
  dmEntitiesOfJson,
  dmLinkEntitiesOf,
  dmWireEntitiesOf,
  normalizeDmEntities,
} from "./dmEntities";

const MEMBERS = ["user-a", "user-b"];
const mention = (start: number, end: number, id = "user-b") => ({
  kind: "mention" as const,
  start,
  end,
  target: { kind: "user" as const, id },
});

describe("normalizeDmEntities", () => {
  it("缺省 = 没有 entity", () => {
    expect(normalizeDmEntities("@bob hi", undefined, MEMBERS)).toEqual({ ok: true, entities: [] });
    expect(normalizeDmEntities("@bob hi", null, MEMBERS)).toEqual({ ok: true, entities: [] });
  });

  it("合法 mention / cashtag 按起点排序；外链由服务端补", () => {
    const body = "$BTC @bob hi";
    const result = normalizeDmEntities(
      body,
      [mention(5, 9), { kind: "cashtag", start: 0, end: 4, symbol: "BTC" }],
      MEMBERS,
    );
    expect(result).toEqual({
      ok: true,
      entities: [{ kind: "cashtag", start: 0, end: 4, symbol: "BTC" }, mention(5, 9)],
    });
    expect(dmEntitiesForBody(body, result.ok ? result.entities : []).map((e) => e.kind)).toEqual([
      "cashtag",
      "mention",
    ]);
  });

  it("区间越界 / 起头字符不对 / 提及不是会话成员 / 重叠 → BAD_REQUEST", () => {
    const cases: unknown[] = [
      [mention(0, 99)],
      [{ ...mention(0, 3), start: 1, end: 4 }],
      [mention(0, 3, "stranger")],
      [mention(0, 3), { kind: "cashtag", start: 2, end: 8, symbol: "BTC" }],
      [{ kind: "link", start: 0, end: 4, href: "https://x.io" }],
      [{ kind: "skill", start: 0, end: 4, skillId: "s1" }],
      [{ kind: "cashtag", start: 0, end: 5, symbol: "BTC" }],
    ];
    for (const raw of cases)
      expect(normalizeDmEntities("@bob $BTC", raw, MEMBERS)).toEqual({
        ok: false,
        error: "BAD_REQUEST",
      });
  });

  it(`entity 数量上限 ${DM_ENTITY_LIMIT}`, () => {
    const body = "@bob ".repeat(DM_ENTITY_LIMIT + 1);
    const raw = Array.from({ length: DM_ENTITY_LIMIT + 1 }, (_, index) =>
      mention(index * 5, index * 5 + 4),
    );
    expect(normalizeDmEntities(body, raw, MEMBERS).ok).toBe(false);
  });
});

describe("外链与落库", () => {
  it("服务端识别外链并按区间去重叠", () => {
    const body = "see https://x.io/a and @bob";
    const entities = dmEntitiesForBody(body, [mention(23, 27)]);
    expect(entities.map((entity) => entity.kind)).toEqual(["link", "mention"]);
    expect(dmLinkEntitiesOf(body)).toEqual([
      { kind: "link", start: 4, end: 18, href: "https://x.io/a" },
    ]);
  });

  it("JSON 往返；坏 JSON / 坏形状当没有", () => {
    const entities = dmEntitiesForBody("$BTC hi", [
      { kind: "cashtag", start: 0, end: 4, symbol: "BTC" },
    ]);
    expect(dmEntitiesOfJson(dmEntitiesJsonOf(entities))).toEqual(entities);
    expect(dmEntitiesJsonOf([])).toBeNull();
    expect(dmEntitiesOfJson("{nope")).toEqual([]);
    expect(dmEntitiesOfJson(JSON.stringify([{ kind: "cashtag", start: "x" }]))).toEqual([]);
  });

  it("kernel entity → 私信可发的几种（bot 提及 / @all / skill / link 丢掉）", () => {
    expect(
      dmWireEntitiesOf([
        { kind: "mention", start: 0, end: 4, target: { kind: "user", id: "u1" } },
        { kind: "mention", start: 5, end: 9, target: { kind: "all" } },
        { kind: "mention", start: 10, end: 14, target: { kind: "bot", id: "b1" } },
        { kind: "cashtag", start: 15, end: 19, symbol: "BTC" },
        { kind: "skill", start: 20, end: 24, skillId: "s1" },
        { kind: "link", start: 25, end: 30, href: "https://x.io" },
      ]),
    ).toEqual([
      { kind: "mention", start: 0, end: 4, target: { kind: "user", id: "u1" } },
      { kind: "cashtag", start: 15, end: 19, symbol: "BTC" },
    ]);
  });

  it("投影补 self：@all 与提及观看者本人", () => {
    expect(
      dmChatEntitiesOf(
        [
          mention(0, 4, "user-a"),
          { kind: "mention", start: 5, end: 9, target: { kind: "all" } },
          mention(10, 14, "user-b"),
        ],
        "user-a",
      ).map((entity) => (entity.kind === "mention" ? entity.self : null)),
    ).toEqual([true, true, false]);
  });
});
