import { describe, expect, it } from "vitest";

import {
  AVATAR_CHOICES,
  BIO_MAX_LENGTH,
  bioDraftTooLong,
  bioDraftValue,
  checkUsernameInput,
  displayNameViolation,
  isPubliclyVisible,
  normalizeBio,
  normalizeUsername,
  publicProfile,
  publicUserProfile,
  sniffAvatarImage,
  squareCrop,
  userAvatarOf,
  validateDisplayName,
} from "./userRules";

describe("user profile rules", () => {
  it("normalizes only ASCII usernames", () => {
    expect(normalizeUsername("Alice123")).toBe("alice123");
    for (const value of ["ab", "a".repeat(21), "alice_1", " alice", "Ａlice", "@alice"])
      expect(() => normalizeUsername(value)).toThrow("VALIDATION_ERROR");
  });
  it("splits the same username rule into client hints without loosening it", () => {
    expect(checkUsernameInput("Alice123")).toEqual({ ok: true, username: "alice123" });
    expect(checkUsernameInput("")).toEqual({ ok: false, issue: "tooShort" });
    expect(checkUsernameInput("ab")).toEqual({ ok: false, issue: "tooShort" });
    expect(checkUsernameInput("a".repeat(21))).toEqual({ ok: false, issue: "tooLong" });
    expect(checkUsernameInput("alice_1")).toEqual({ ok: false, issue: "invalidCharacters" });
    // normalizeUsername 委托同一实现：凡 check 拒绝的，服务端也必须拒绝（反之亦然）。
    for (const value of ["", "ab", "a".repeat(21), "alice_1", " alice", "Ａlice", "@alice"])
      expect(checkUsernameInput(value).ok).toBe(false);
    for (const value of ["abc", "Alice123", "a".repeat(20)])
      expect(normalizeUsername(value)).toBe(
        checkUsernameInput(value).ok ? value.toLowerCase() : "",
      );
  });
  it("counts Unicode code points and rejects ambiguous display names", () => {
    expect(() => validateDisplayName("😀".repeat(40))).not.toThrow();
    expect(() => validateDisplayName(null)).not.toThrow();
    for (const value of ["", " alice", "alice ", "e\u0301", "a\nb", "😀".repeat(41)])
      expect(() => validateDisplayName(value)).toThrow("VALIDATION_ERROR");
  });
  it("allows joiners while rejecting control characters and lone surrogates", () => {
    for (const value of ["👨‍👩‍👧‍👦", "🧑‍💻", "می\u200cروم", "a\u200db"])
      expect(() => validateDisplayName(value)).not.toThrow();
    for (const value of [
      "\ud800",
      "\udc00",
      "\ud800\u200d\udc00",
      "\ud800\u200c\udc00",
      "a\u200bb",
      "a\u061cb",
      "a\u200eb",
      "a\u200fb",
      "a\u202eb",
      "a\u2066b",
      "a\u2069b",
      "🧑‍💻".repeat(14),
    ])
      expect(() => validateDisplayName(value)).toThrow("VALIDATION_ERROR");
  });
  it("细分昵称校验原因，供客户端给具体提示（服务端仍只回 VALIDATION_ERROR）", () => {
    expect(displayNameViolation("Alice")).toBeNull();
    expect(displayNameViolation("😀".repeat(40))).toBeNull();
    expect(displayNameViolation("")).toBe("EMPTY");
    expect(displayNameViolation("a".repeat(41))).toBe("TOO_LONG");
    expect(displayNameViolation("e\u0301")).toBe("NOT_NFC");
    expect(displayNameViolation(" alice")).toBe("SURROUNDING_WHITESPACE");
    expect(displayNameViolation("alice\nbob")).toBe("INVALID_CHARACTER");
    // ZWJ 联合 emoji 与波斯语 ZWNJ 都放行
    expect(displayNameViolation("👨‍👩‍👧‍👦")).toBeNull();
  });
  it("预设头像只剩 default（SIGLA-1935）", () => {
    expect([...AVATAR_CHOICES]).toEqual(["default"]);
  });
  it("projects public fields explicitly and hides unnamed users", () => {
    const user = {
      userId: crypto.randomUUID(),
      username: "alice",
      displayName: null,
      avatar: { kind: "preset" as const, id: "default" as const },
      followerCount: 0,
      followingCount: 0,
      bio: null,
      showTradingStats: true,
      discoverable: true,
      walletAddress: "secret",
      createdAt: "private",
      usernameChangeAvailableAt: null,
    };
    expect(Object.keys(publicProfile(user)).sort()).toEqual([
      "avatar",
      "displayName",
      "followerCount",
      "followingCount",
      "userId",
      "username",
    ]);
    expect(() => publicProfile({ ...user, username: null })).toThrow("USER_NOT_FOUND");
    expect(isPubliclyVisible(user)).toBe(true);
    expect(isPubliclyVisible({ ...user, username: null })).toBe(false);
  });
  it("个人主页公开资料：地址只在公开交易表现打开时出现（ADR-0247）", () => {
    const user = {
      userId: "u1",
      username: "alice",
      displayName: null,
      avatar: { kind: "preset" as const, id: "default" as const },
      followerCount: 0,
      followingCount: 0,
      bio: "hi",
      showTradingStats: true,
      discoverable: true,
      walletAddress: "0xabc",
      createdAt: "2026-01-02T00:00:00.000Z",
      usernameChangeAvailableAt: null,
    };
    expect(publicUserProfile(user)).toMatchObject({
      bio: "hi",
      joinedAt: user.createdAt,
      walletAddress: "0xabc",
    });
    const hidden = publicUserProfile({ ...user, showTradingStats: false });
    expect(hidden).not.toHaveProperty("walletAddress");
    expect(JSON.stringify(hidden)).not.toContain("0xabc");
  });
  it("简介：空串归 null，160 code point 内通过，超出被拒", () => {
    expect(normalizeBio("")).toBeNull();
    expect(normalizeBio(null)).toBeNull();
    expect(normalizeBio("字".repeat(160))).toBe("字".repeat(160));
    expect(normalizeBio("😀".repeat(160))).toBe("😀".repeat(160));
    expect(() => normalizeBio("x".repeat(161))).toThrow("VALIDATION_ERROR");
    expect(normalizeBio("   \n\t ")).toBeNull();
    expect(normalizeBio("  hi  ")).toBe("hi");
    expect(normalizeBio(` ${"x".repeat(160)} `)).toBe("x".repeat(160));
  });
});

describe("userAvatarOf", () => {
  const urlOf = (key: string) => `https://media.sigla.pro/${key}`;
  it("上传头像拼公开 URL，预设（含未知 key）回落默认", () => {
    expect(userAvatarOf("upload", "avatars/u1/1.webp", urlOf)).toEqual({
      kind: "upload",
      url: "https://media.sigla.pro/avatars/u1/1.webp",
    });
    expect(userAvatarOf("preset", "default", urlOf)).toEqual({ kind: "preset", id: "default" });
    expect(userAvatarOf("preset", "preset_02", urlOf)).toEqual({ kind: "preset", id: "default" });
  });
});

describe("sniffAvatarImage", () => {
  it("按魔数判 JPG / PNG / WebP，其余（含 GIF、SVG、空）拒绝", () => {
    expect(sniffAvatarImage(Uint8Array.of(0xff, 0xd8, 0xff, 0xe0))).toBe("jpeg");
    expect(sniffAvatarImage(Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0))).toBe(
      "png",
    );
    const webp = new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 ");
    expect(sniffAvatarImage(webp)).toBe("webp");
    expect(sniffAvatarImage(new TextEncoder().encode("GIF89a"))).toBeNull();
    expect(sniffAvatarImage(new TextEncoder().encode("<svg xmlns="))).toBeNull();
    expect(sniffAvatarImage(new Uint8Array())).toBeNull();
  });
});

describe("squareCrop", () => {
  it("横图居中裁左右、竖图居中裁上下，输出上限 512 不放大", () => {
    expect(squareCrop(2000, 1000)).toEqual({ sx: 500, sy: 0, side: 1000, output: 512 });
    expect(squareCrop(600, 900)).toEqual({ sx: 0, sy: 150, side: 600, output: 512 });
    expect(squareCrop(300, 300)).toEqual({ sx: 0, sy: 0, side: 300, output: 300 });
  });
});

describe("bio 草稿规则（两壳编辑器共用）", () => {
  it("提交值先 trim，纯空白 = 清空", () => {
    expect(bioDraftValue("  hello  ")).toBe("hello");
    expect(bioDraftValue("   ")).toBeNull();
  });

  it("按 trim 后 code point 计长", () => {
    expect(bioDraftTooLong("😀".repeat(BIO_MAX_LENGTH))).toBe(false);
    expect(bioDraftTooLong("😀".repeat(BIO_MAX_LENGTH + 1))).toBe(true);
    expect(bioDraftTooLong(`${" ".repeat(10)}${"a".repeat(BIO_MAX_LENGTH)}`)).toBe(false);
  });
});
