/**
 * commentFrame —— **文档零记载频道**的解码纪律：吃两种、忽略两种、缺字段一律降级不崩。
 */
import { describe, expect, it } from "vitest";

import { decodeCommentMessage } from "./commentFrame";

/** 实测形态的一条 `comment_created`（信封 + 完整 comment 对象）。 */
const created = (comment: Record<string, unknown>) => ({
  connection_id: "c1",
  topic: "comments",
  type: "comment_created",
  timestamp: 1,
  payload: comment,
});

const fullComment = {
  id: "1900",
  parentCommentID: null,
  createdAt: "2026-08-04T10:00:00Z",
  body: "gm",
  reactionCount: 7,
  reactions: [{ reactionType: "HEART", profile: { proxyWallet: "0xa" } }],
  media: [{ url: "https://giphy/1.gif", altText: "cat", provider: "giphy" }],
  profile: {
    name: "leen",
    pseudonym: "Beneficial-Act",
    displayUsernamePublic: true,
    proxyWallet: "0xAbC",
    profileImage: "https://img/1.png",
    bio: "…",
    positions: [{ tokenId: "77", positionSize: "126000000" }],
  },
};

describe("decodeCommentMessage —— 吃什么", () => {
  it("`comment_created` → 线格式（字段原样搬运，未知字段不带过来）", () => {
    const frame = decodeCommentMessage(created(fullComment));
    expect(frame).toEqual({
      kind: "created",
      comment: {
        id: "1900",
        parentCommentID: null,
        createdAt: "2026-08-04T10:00:00Z",
        likeCount: 0,
        body: "gm",
        media: [{ url: "https://giphy/1.gif", altText: "cat" }],
        profile: {
          name: "leen",
          pseudonym: "Beneficial-Act",
          displayUsernamePublic: true,
          proxyWallet: "0xAbC",
          profileImage: "https://img/1.png",
          positions: [{ tokenId: "77", positionSize: "126000000" }],
        },
      },
    });
  });

  it("🔴 帧自带的 `reactionCount` / `reactions[]` 一个都不上线，`likeCount` 恒 0", () => {
    const frame = decodeCommentMessage(created(fullComment));
    // 去重口径只在 BFF 有一份（ADR-0088 D4）；新生评论此刻没人赞过。
    expect(frame).toMatchObject({ kind: "created", comment: { likeCount: 0 } });
    expect(JSON.stringify(frame)).not.toContain("reactionCount");
  });

  it("`comment_removed` 两种 payload 形状都认（形状无一手证据）", () => {
    expect(decodeCommentMessage({ type: "comment_removed", payload: { id: "42" } })).toEqual({
      kind: "removed",
      id: "42",
    });
    expect(decodeCommentMessage({ type: "comment_removed", payload: "42" })).toEqual({
      kind: "removed",
      id: "42",
    });
  });

  it("`comments/comment_created` 这种带前缀的 type 也认", () => {
    expect(
      decodeCommentMessage({ ...created(fullComment), type: "comments/comment_created" }),
    ).toMatchObject({ kind: "created" });
  });

  it("🔴 `reaction_created` / `reaction_removed` v1 不吃", () => {
    expect(decodeCommentMessage({ type: "reaction_created", payload: fullComment })).toBeNull();
    expect(decodeCommentMessage({ type: "reaction_removed", payload: { id: "1" } })).toBeNull();
  });
});

describe("decodeCommentMessage —— 线上真帧（2026-08-05 抓）", () => {
  /**
   * 🔴 **原样抄自线上**（`wss://ws-live-data.polymarket.com`，`topic:"comments"` 无 filters 对照组抓到的
   * 一条真 `comment_created`）——编造 fixture 正是本域出过事的地方。
   *
   * 值得注意的三点：`type` **无 `comments/` 前缀**；payload **没有 `reactions[]`**（只有 `reactionCount`，
   * 而我们两个都不读）；无附件时**整个 `media` 键不下发**（不是 `null`）。
   */
  const LIVE_FRAME = {
    connection_id: "gWQAnm-sUWeIKEjQOA==",
    payload: {
      body: "Before you lose more",
      createdAt: "2026-08-05T00:39:59.259679Z",
      id: "3201725",
      parentCommentID: "3201700",
      parentEntityID: 10684,
      parentEntityType: "Series",
      profile: {
        baseAddress: "0xe90f976061739aff274bed012dfc9f8e43793f5b",
        displayUsernamePublic: true,
        name: "WPMWM",
        positions: [
          {
            positionSize: "2000000",
            tokenId:
              "17363229451847557164309972339096043227080745798653225145232484921758150143395",
          },
        ],
        proxyWallet: "0xa733d142a271e1b008c6e0126bf55cebde626f9c",
        pseudonym: "Active-Breakdown",
      },
      reactionCount: 0,
      replyAddress: "0xe90f976061739aff274bed012dfc9f8e43793f5b",
      reportCount: 0,
      userAddress: "0xe90f976061739aff274bed012dfc9f8e43793f5b",
    },
    timestamp: 1785890399381,
    topic: "comments",
    type: "comment_created",
  };

  it("真帧解出回复归属 + 持仓原料，线格式外的字段一个不带", () => {
    expect(decodeCommentMessage(LIVE_FRAME)).toEqual({
      kind: "created",
      comment: {
        id: "3201725",
        parentCommentID: "3201700",
        createdAt: "2026-08-05T00:39:59.259679Z",
        likeCount: 0,
        body: "Before you lose more",
        profile: {
          name: "WPMWM",
          pseudonym: "Active-Breakdown",
          displayUsernamePublic: true,
          proxyWallet: "0xa733d142a271e1b008c6e0126bf55cebde626f9c",
          positions: [
            {
              tokenId:
                "17363229451847557164309972339096043227080745798653225145232484921758150143395",
              positionSize: "2000000",
            },
          ],
        },
      },
    });
  });
});

describe("decodeCommentMessage —— 缺字段的降级", () => {
  it("`id` / `createdAt` 缺任一 → 整帧丢（半条评论 = 没时间的幽灵行）", () => {
    expect(decodeCommentMessage(created({ createdAt: "2026-08-04T10:00:00Z" }))).toBeNull();
    expect(decodeCommentMessage(created({ id: "1" }))).toBeNull();
    expect(decodeCommentMessage(created({ id: "1", createdAt: "" }))).toBeNull();
  });

  it("只有 id + createdAt 的最小帧 → 仍是合法一帧（其余字段整键不出现）", () => {
    expect(decodeCommentMessage(created({ id: "1", createdAt: "t" }))).toEqual({
      kind: "created",
      comment: { id: "1", createdAt: "t", likeCount: 0 },
    });
  });

  it("数字形态的 id / parentCommentID 收（同频道别的帧上它们就是数字）", () => {
    const frame = decodeCommentMessage(
      created({ id: 1900, createdAt: "t", parentCommentID: 1800 }),
    );
    expect(frame).toMatchObject({
      kind: "created",
      comment: { id: "1900", parentCommentID: "1800" },
    });
  });

  it("🔴 数字形态的 tokenId / positionSize **丢掉**（精度在 JSON.parse 那步就没了）", () => {
    const frame = decodeCommentMessage(
      created({
        id: "1",
        createdAt: "t",
        profile: {
          positions: [
            { tokenId: 77, positionSize: "126000000" },
            { tokenId: "77", positionSize: 1e21 },
            { tokenId: "77", positionSize: "126000000" },
          ],
        },
      }),
    );
    // 收下损坏的份额 = 画一个错的徽章；丢掉只是少一个徽章。
    expect(frame).toMatchObject({
      kind: "created",
      comment: { profile: { positions: [{ tokenId: "77", positionSize: "126000000" }] } },
    });
  });

  it("形状不对的子结构降级成「没有」，不崩也不丢整帧", () => {
    const frame = decodeCommentMessage(
      created({
        id: "1",
        createdAt: "t",
        body: 42, // 非串
        media: "nope", // 非数组
        profile: { positions: { bad: true }, name: 7 },
      }),
    );
    expect(frame).toEqual({
      kind: "created",
      comment: { id: "1", createdAt: "t", likeCount: 0, profile: {} },
    });
  });

  it("无 url 的附件项丢掉（壳失败时整块摘掉，这里也不留空壳）", () => {
    const frame = decodeCommentMessage(
      created({ id: "1", createdAt: "t", media: [{ url: "" }, { altText: "x" }] }),
    );
    expect(frame).toMatchObject({ kind: "created", comment: { media: [] } });
  });

  it("非对象 / 无 type / 未知 type → null（空 ack 帧由 transport 挡在外面）", () => {
    expect(decodeCommentMessage(null)).toBeNull();
    expect(decodeCommentMessage("PONG")).toBeNull();
    expect(decodeCommentMessage({ payload: fullComment })).toBeNull();
    expect(decodeCommentMessage({ type: "whatever_new", payload: fullComment })).toBeNull();
  });
});
