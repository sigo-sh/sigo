import { describe, expect, it } from "vitest";

import type { CommentDto } from "./commentDto";
import { mapComment } from "./mapComment";

const dtoWith = (fields: Partial<CommentDto>): CommentDto => ({
  id: "c1",
  createdAt: "2026-08-04T00:00:00Z",
  body: "gm",
  likeCount: 0,
  ...fields,
});

describe("mapComment（ACL 边界）", () => {
  /** 🔴 `positionSize` 是 6 位小数的整数原始值（data-api 六组交叉验证）。 */
  it("positionSize ÷1e6 成份额，全程 BigNumber 不失真", () => {
    const comment = mapComment(
      dtoWith({
        profile: {
          positions: [
            { tokenId: "t1", positionSize: "126000000" },
            { tokenId: "t2", positionSize: "105894961828" },
          ],
        },
      }),
    );

    expect(comment.positions.map((p) => p.shares.toString())).toEqual(["126", "105894.961828"]);
  });

  it("media 数组取首个可用附件；无 url 的项当没有", () => {
    expect(
      mapComment(dtoWith({ media: [{ url: "https://x/a.gif", altText: "a" }] })).content,
    ).toEqual({
      kind: "text-media",
      text: "gm",
      media: { url: "https://x/a.gif", altText: "a" },
    });

    expect(mapComment(dtoWith({ body: null, media: [{ url: "" }] })).content).toEqual({
      kind: "empty",
    });
  });

  it("首项无 url 时取后面那个可用的（不是直接放弃）", () => {
    const comment = mapComment(
      dtoWith({ media: [{ url: "" }, { url: "https://x/b.gif", altText: null }] }),
    );

    expect(comment.content).toEqual({
      kind: "text-media",
      text: "gm",
      media: { url: "https://x/b.gif", altText: null },
    });
  });

  it("media 为 null（上游无附件时不是空数组）⇒ 只有正文", () => {
    expect(mapComment(dtoWith({ media: null })).content).toEqual({ kind: "text", text: "gm" });
  });

  /** 缺 `displayUsernamePublic` 按 false 处理——那一档的 name 是系统占位串，宁可回落。 */
  it("profile 缺省归一：无 displayUsernamePublic ⇒ 不走 handle 档", () => {
    const comment = mapComment(
      dtoWith({ profile: { name: "Saucewalker22 - 10714", pseudonym: "Beneficial-Act" } }),
    );

    expect(comment.author.displayName).toEqual({ kind: "pseudonym", value: "Beneficial-Act" });
  });

  it("profile 整个缺席也不崩（落 anon）", () => {
    expect(mapComment(dtoWith({})).author.displayName).toEqual({ kind: "anon" });
  });

  it("parentCommentID 直搬（上游大写拼写只到 ACL 为止）", () => {
    expect(mapComment(dtoWith({ parentCommentID: "c0" })).parentCommentId).toBe("c0");
    expect(mapComment(dtoWith({})).parentCommentId).toBeNull();
  });
});
