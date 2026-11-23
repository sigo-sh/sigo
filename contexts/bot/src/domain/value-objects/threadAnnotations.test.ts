import { describe, expect, it } from "vitest";

import {
  normalizeReactionEmoji,
  REACTION_MAX_LENGTH,
  reactionsOf,
  REPLY_EXCERPT_MAX_CHARS,
  replyRefOf,
} from "./threadAnnotations";

describe("replyRefOf", () => {
  it("解出 id / 作者 / 摘录；缺键 / 坏形状 → null；超长摘录裁到上限", () => {
    expect(
      replyRefOf({ replyTo: { id: "m1", author: "bot", excerpt: "vault APR is 12%" } }),
    ).toEqual({ id: "m1", author: "bot", excerpt: "vault APR is 12%" });
    expect(replyRefOf({ replyTo: { id: "", author: "bot", excerpt: "x" } })).toBeNull();
    expect(replyRefOf({ replyTo: { id: "m1", author: "system", excerpt: "x" } })).toBeNull();
    expect(replyRefOf({ replyTo: { id: "m1", author: "bot" } })).toBeNull();
    expect(replyRefOf(undefined)).toBeNull();
    expect(
      replyRefOf({ replyTo: { id: "m1", author: "human", excerpt: "x".repeat(900) } })?.excerpt,
    ).toHaveLength(REPLY_EXCERPT_MAX_CHARS);
  });
});

describe("reactionsOf", () => {
  it("解出聚合；坏一项整组当没有；超过种类上限当没有", () => {
    expect(reactionsOf({ reactions: [{ emoji: "👍", count: 1, mine: true }] })).toEqual([
      { emoji: "👍", count: 1, mine: true },
    ]);
    expect(
      reactionsOf({
        reactions: [
          { emoji: "👍", count: 1, mine: true },
          { emoji: "", count: 1, mine: true },
        ],
      }),
    ).toEqual([]);
    expect(reactionsOf({ reactions: [{ emoji: "👍", count: 0, mine: true }] })).toEqual([]);
    expect(reactionsOf({ reactions: [{ emoji: "👍", count: 1, mine: "yes" }] })).toEqual([]);
    expect(reactionsOf({})).toEqual([]);
  });
});

describe("normalizeReactionEmoji", () => {
  it("去空白、限长；空 / 超长 / 非字符串 → null", () => {
    expect(normalizeReactionEmoji("  👍 ")).toBe("👍");
    expect(normalizeReactionEmoji("")).toBeNull();
    expect(normalizeReactionEmoji("x".repeat(REACTION_MAX_LENGTH + 1))).toBeNull();
    expect(normalizeReactionEmoji(1)).toBeNull();
  });
});
