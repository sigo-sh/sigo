import { describe, expect, it } from "vitest";

import { PredictionComment, type PredictionCommentFields } from "./PredictionComment";

/** 零宽空格 —— 实测置顶评论正文里塞满这个（刷赞 / 绕去重用）。 */
const ZERO_WIDTH_SPACE = "\u200B";

const commentWith = (fields: Partial<PredictionCommentFields>) =>
  new PredictionComment({
    id: "c1",
    parentCommentId: null,
    createdAtIso: "2026-08-04T00:00:00Z",
    body: "gm",
    media: null,
    likeCount: 0,
    author: {
      proxyWallet: "0xAbC0000000000000000000000000000000000001",
      name: null,
      pseudonym: null,
      displayUsernamePublic: false,
      avatarUrl: null,
    },
    positions: [],
    ...fields,
  });

const gif = { url: "https://media.giphy.com/x.gif", altText: "shrug" };

describe("PredictionComment.content 四档判别式", () => {
  it("有正文无附件 ⇒ text（正文已剥不可见字符 + trim）", () => {
    const content = commentWith({ body: `  gm${ZERO_WIDTH_SPACE} everyone ` }).content;

    expect(content).toEqual({ kind: "text", text: "gm everyone" });
  });

  it("纯 GIF（上游 body 就是 null）⇒ media", () => {
    const content = commentWith({ body: null, media: gif }).content;

    expect(content).toEqual({ kind: "media", media: gif });
  });

  it("正文 + GIF ⇒ text-media", () => {
    const content = commentWith({ body: "lol", media: gif }).content;

    expect(content).toEqual({ kind: "text-media", text: "lol", media: gif });
  });

  /** 🔴 这一档是判别式存在的理由：两个可空字段的写法下，壳漏掉它没有任何红灯。 */
  it("正文全是零宽空格且无附件 ⇒ empty（壳整条不渲）", () => {
    const content = commentWith({ body: ZERO_WIDTH_SPACE.repeat(12), media: null }).content;

    expect(content).toEqual({ kind: "empty" });
  });

  /** 🔴 ZWJ 是**功能字符**：剥了它，正文里的家庭 emoji 会当场散成三个人。 */
  it("ZWJ 拼的 emoji 序列原样留住（只剥零宽空格那类隐形垃圾）", () => {
    const family = "\uD83D\uDC68\u200D\uD83D\uDC69\u200D\uD83D\uDC67";
    const content = commentWith({ body: `${family}${ZERO_WIDTH_SPACE} gm` }).content;

    expect(content).toEqual({ kind: "text", text: `${family} gm` });
  });

  it("body 为 null 且无附件 ⇒ empty", () => {
    expect(commentWith({ body: null, media: null }).content).toEqual({ kind: "empty" });
  });
});

describe("PredictionComment.author.displayName 兜底链", () => {
  it("displayUsernamePublic 为真且 name 非空 ⇒ handle", () => {
    const author = commentWith({
      author: {
        proxyWallet: "0xAbC0000000000000000000000000000000000001",
        name: `  Alice${ZERO_WIDTH_SPACE} `,
        pseudonym: "Secondary-Lilac",
        displayUsernamePublic: true,
        avatarUrl: null,
      },
    }).author;

    expect(author.displayName).toEqual({ kind: "handle", value: "Alice" });
  });

  /** 🔴 判据是这个布尔，不是「name 非空」——为 false 时那个 name 是系统占位串。 */
  it("displayUsernamePublic 为假 ⇒ 落 pseudonym，name 里的系统占位串不印", () => {
    const author = commentWith({
      author: {
        proxyWallet: "0xAbC0000000000000000000000000000000000001",
        name: "Saucewalker22 - 10714",
        pseudonym: "Beneficial-Act",
        displayUsernamePublic: false,
        avatarUrl: null,
      },
    }).author;

    expect(author.displayName).toEqual({ kind: "pseudonym", value: "Beneficial-Act" });
  });

  /** 🔴 实测 5/752 行没有 pseudonym ⇒ 它**不是无条件档**，截地址兜底必须留。 */
  it("pseudonym 缺失 ⇒ 落 address（全长地址，截几位归壳）", () => {
    const author = commentWith({
      author: {
        proxyWallet: "0xAbC0000000000000000000000000000000000001",
        name: null,
        pseudonym: null,
        displayUsernamePublic: false,
        avatarUrl: null,
      },
    }).author;

    expect(author.displayName).toEqual({
      kind: "address",
      value: "0xAbC0000000000000000000000000000000000001",
    });
  });

  it("连地址都没有 ⇒ anon（文案归壳，entity 不产出串）", () => {
    const author = commentWith({
      author: {
        proxyWallet: null,
        name: null,
        pseudonym: null,
        displayUsernamePublic: false,
        avatarUrl: null,
      },
    }).author;

    expect(author.displayName).toEqual({ kind: "anon" });
  });

  it("displayUsernamePublic 为真但 name 剥完为空 ⇒ 继续往下落，不出空 handle", () => {
    const author = commentWith({
      author: {
        proxyWallet: "0xAbC0000000000000000000000000000000000001",
        name: ZERO_WIDTH_SPACE,
        pseudonym: "Secondary-Lilac",
        displayUsernamePublic: true,
        avatarUrl: null,
      },
    }).author;

    expect(author.displayName).toEqual({ kind: "pseudonym", value: "Secondary-Lilac" });
  });

  it("proxyWallet 原样不归一大小写（比较时才 sameAddress）", () => {
    expect(commentWith({}).author.proxyWallet).toBe("0xAbC0000000000000000000000000000000000001");
  });
});

describe("PredictionComment 其余字段", () => {
  it("positions 的份额进 BigNumber", () => {
    const comment = commentWith({ positions: [{ tokenId: "t1", shares: "2370.5" }] });

    expect(comment.positions[0]!.shares.toString()).toBe("2370.5");
  });

  it("likeCount 原样收（BFF 已按 proxyWallet 去重算好）", () => {
    expect(commentWith({ likeCount: 25 }).likeCount).toBe(25);
  });

  it("parentCommentId 非 null 即回复", () => {
    expect(commentWith({ parentCommentId: "c0" }).isRoot).toBe(false);
    expect(commentWith({ parentCommentId: null }).isRoot).toBe(true);
  });
});
