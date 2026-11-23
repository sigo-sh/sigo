import { describe, expect, it } from "vitest";

import {
  groupMentionDenialOf,
  groupMentionRecipients,
  groupMentionsOfEntities,
  normalizeGroupMentions,
} from "./groupMentions";

describe("normalizeGroupMentions", () => {
  const body = "hi @alice and @bob";

  it("缺省 / 空数组 → 空", () => {
    expect(normalizeGroupMentions(body, undefined, "member")).toEqual({ ok: true, mentions: [] });
    expect(normalizeGroupMentions(body, null, "member")).toEqual({ ok: true, mentions: [] });
    expect(normalizeGroupMentions(body, [], "member")).toEqual({ ok: true, mentions: [] });
  });

  it("合法区间按起点排序原样保留", () => {
    const result = normalizeGroupMentions(
      body,
      [
        { kind: "user", start: 14, end: 18, userId: "u-bob" },
        { kind: "user", start: 3, end: 9, userId: "u-alice" },
      ],
      "member",
    );
    expect(result).toEqual({
      ok: true,
      mentions: [
        { kind: "user", start: 3, end: 9, userId: "u-alice" },
        { kind: "user", start: 14, end: 18, userId: "u-bob" },
      ],
    });
  });

  it.each([
    ["不是数组", "x"],
    ["越界", [{ kind: "user", start: 14, end: 99, userId: "u" }]],
    ["空区间", [{ kind: "user", start: 3, end: 3, userId: "u" }]],
    ["不以 @ 起头", [{ kind: "user", start: 4, end: 9, userId: "u" }]],
    [
      "区间重叠",
      [
        { kind: "user", start: 3, end: 9, userId: "a" },
        { kind: "user", start: 8, end: 12, userId: "b" },
      ],
    ],
    ["未知种类", [{ kind: "role", start: 3, end: 9 }]],
    ["userId 非字符串", [{ kind: "user", start: 3, end: 9, userId: 1 }]],
    ["非整数下标", [{ kind: "user", start: 3.5, end: 9, userId: "u" }]],
  ])("%s → BAD_REQUEST", (_, raw) => {
    expect(normalizeGroupMentions(body, raw, "member")).toEqual({
      ok: false,
      error: "BAD_REQUEST",
    });
  });

  it("超过协议上限 → BAD_REQUEST", () => {
    const text = "@a ".repeat(21);
    const raw = Array.from({ length: 21 }, (_, index) => ({
      kind: "user",
      start: index * 3,
      end: index * 3 + 2,
      userId: `u${index}`,
    }));
    expect(normalizeGroupMentions(text, raw, "admin")).toEqual({ ok: false, error: "BAD_REQUEST" });
  });

  it("@全体 只有 admin 及以上", () => {
    const raw = [{ kind: "all", start: 0, end: 4 }];
    expect(normalizeGroupMentions("@all hi", raw, "moderator")).toEqual({
      ok: false,
      error: "MENTION_ALL_FORBIDDEN",
    });
    expect(normalizeGroupMentions("@all hi", raw, "admin")).toEqual({
      ok: true,
      mentions: [{ kind: "all", start: 0, end: 4 }],
    });
    expect(normalizeGroupMentions("@all hi", raw, "owner").ok).toBe(true);
  });
});

describe("groupMentionRecipients", () => {
  it("提及与回复合并去重、排除自己；同一人既被回复又被 @ 记为回复", () => {
    expect(
      groupMentionRecipients({
        senderId: "me",
        mentions: [
          { kind: "user", start: 0, end: 2, userId: "a" },
          { kind: "user", start: 3, end: 5, userId: "b" },
          { kind: "user", start: 6, end: 8, userId: "a" },
          { kind: "user", start: 9, end: 11, userId: "me" },
          { kind: "all", start: 12, end: 16 },
        ],
        replyToSenderId: "b",
      }),
    ).toEqual([
      { userId: "b", kind: "reply" },
      { userId: "a", kind: "mention" },
    ]);
  });

  it("回复自己不算", () => {
    expect(groupMentionRecipients({ senderId: "me", mentions: [], replyToSenderId: "me" })).toEqual(
      [],
    );
  });
});

describe("groupMentionsOfEntities", () => {
  it("kernel mention → 群 wire，只取 mention（cashtag / 链接当普通文字）", () => {
    expect(
      groupMentionsOfEntities([
        { kind: "mention", start: 3, end: 9, target: { kind: "user", id: "u-alice" } },
        { kind: "mention", start: 10, end: 14, target: { kind: "all" } },
        { kind: "cashtag", start: 15, end: 19, symbol: "BTC" },
        { kind: "link", start: 20, end: 33, href: "https://x.io/a" },
      ]),
    ).toEqual([
      { kind: "user", start: 3, end: 9, userId: "u-alice" },
      { kind: "all", start: 10, end: 14 },
    ]);
  });

  it("R9 上限可由自动群模板 / 单群覆盖调（SIGLA-2346），缺省 = 5 / 新成员 1", () => {
    const users = (count: number) =>
      Array.from({ length: count }, (_, index) => ({
        kind: "user" as const,
        userId: `u${String(index)}`,
        start: index * 3,
        end: index * 3 + 2,
      }));
    expect(groupMentionDenialOf(users(5), "standard")).toBeNull();
    expect(groupMentionDenialOf(users(6), "standard")).toBe("TOO_MANY_MENTIONS");
    expect(groupMentionDenialOf(users(3), "standard", { standard: 2, newMember: 1 })).toBe(
      "TOO_MANY_MENTIONS",
    );
    expect(groupMentionDenialOf(users(2), "new", { standard: 2, newMember: 2 })).toBeNull();
  });
});
