import { describe, expect, it } from "vitest";

import { PredictionComment } from "../../entities/PredictionComment";
import { groupCommentThreads } from "./commentThreads";

const comment = (id: string, parentCommentId: string | null = null) =>
  new PredictionComment({
    id,
    parentCommentId,
    createdAtIso: "2026-08-04T00:00:00Z",
    body: id,
    media: null,
    likeCount: 0,
    author: {
      proxyWallet: null,
      name: null,
      pseudonym: null,
      displayUsernamePublic: false,
      avatarUrl: null,
    },
    positions: [],
  });

describe("groupCommentThreads", () => {
  it("根保序、回复挂到各自的父上", () => {
    const threads = groupCommentThreads([
      comment("r1"),
      comment("a1", "r1"),
      comment("r2"),
      comment("b1", "r2"),
    ]);

    expect(threads.map((t) => t.root.id)).toEqual(["r1", "r2"]);
    expect(threads[0]!.replies.map((r) => r.id)).toEqual(["a1"]);
    expect(threads[1]!.replies.map((r) => r.id)).toEqual(["b1"]);
  });

  it("同一根的多条回复按上游数组里的出现顺序（这里不重排）", () => {
    const threads = groupCommentThreads([comment("r1"), comment("a2", "r1"), comment("a1", "r1")]);

    expect(threads[0]!.replies.map((r) => r.id)).toEqual(["a2", "a1"]);
  });

  /** 🔴 严格一层由结构保证：回复只往**根**表里认父 ⇒ 二层回复没有落点。 */
  it("回复的回复不冒充第二层，也不提升成根（严格一层）", () => {
    const threads = groupCommentThreads([comment("r1"), comment("a1", "r1"), comment("x", "a1")]);

    expect(threads).toHaveLength(1);
    expect(threads[0]!.replies.map((r) => r.id)).toEqual(["a1"]);
  });

  it("父不在数组里时不崩：孤儿丢掉，不提升成根", () => {
    const threads = groupCommentThreads([comment("r1"), comment("orphan", "missing")]);

    expect(threads.map((t) => t.root.id)).toEqual(["r1"]);
    expect(threads[0]!.replies).toEqual([]);
  });

  it("空数组 → 空结果", () => {
    expect(groupCommentThreads([])).toEqual([]);
  });
});
