import { act, createElement, useEffect } from "react";
import { createRoot } from "test-renderer";
import { describe, expect, it } from "vitest";

import {
  bioValueOf,
  buildProfileUpdate,
  displayNameValueOf,
  draftFromSubject,
  type ProfileEditIssue,
  type ProfileEditSubject,
} from "./profileEditRules";
import { useProfileEditDraft, type ProfileEditController } from "./useProfileEditDraft";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const subject: ProfileEditSubject = {
  username: "alice",
  displayName: null,
  avatar: { kind: "preset", id: "default" } as const,
  walletAddress: "0x1111111111111111111111111111111111111111",
  bio: null,
  showTradingStats: true,
  discoverable: true,
};

const CALLBACKS = {
  onSave: () => Promise.reject(new Error("not used")),
  identityScope: "scope",
  isIdentityCurrent: true,
} as const;

/** 渲染期不写外部变量（react-hooks/globals）：在 effect 里把最新返回值交出去。 */
function Probe({
  displayName,
  bio,
  onReady,
}: {
  displayName: string;
  bio: string;
  onReady: (controller: ProfileEditController) => void;
}) {
  const controller = useProfileEditDraft({ ...subject, displayName, bio }, CALLBACKS);
  useEffect(() => {
    onReady(controller);
  }, [controller, onReady]);
  return null;
}

/** 以输入原文起草稿，读编辑 controller 的判定（判定本身归 `@sigla/users` 的 `profileDraftCheckOf`）。 */
async function issuesOf(
  displayName: string,
  bio = "",
): Promise<{ issue: ProfileEditIssue | null; bioIssue: "tooLong" | null }> {
  const captured: { current: ProfileEditController | undefined } = { current: undefined };
  const root = createRoot();
  await act(async () =>
    root.render(
      createElement(Probe, {
        displayName,
        bio,
        onReady: (controller) => {
          captured.current = controller;
        },
      }),
    ),
  );
  const controller = captured.current;
  if (controller === undefined) throw new Error("controller not captured");
  await act(async () => root.unmount());
  return { issue: controller.issue, bioIssue: controller.bioIssue };
}

async function displayNameIssueOf(input: string): Promise<ProfileEditIssue | null> {
  return (await issuesOf(input)).issue;
}

async function bioIssueOf(input: string): Promise<"tooLong" | null> {
  return (await issuesOf("", input)).bioIssue;
}

describe("昵称编辑纯规则（SIGLA-1633）", () => {
  it("清空以 null 表达：空串与纯空白都算清空，不复制用户名或本机备注", async () => {
    expect(displayNameValueOf("")).toBeNull();
    expect(displayNameValueOf("   ")).toBeNull();
    expect(displayNameValueOf("\n\t")).toBeNull();
    expect(displayNameValueOf("Alice")).toBe("Alice");
    expect(await displayNameIssueOf("")).toBeNull();
    expect(await displayNameIssueOf("   ")).toBeNull();
  });

  it("1–40 Unicode code points 按码点计数（emoji 算 1），41 个报 tooLong", async () => {
    expect(await displayNameIssueOf("😀".repeat(40))).toBeNull();
    expect(await displayNameIssueOf("😀".repeat(41))).toBe("tooLong");
    expect(await displayNameIssueOf("a".repeat(40))).toBeNull();
    expect(await displayNameIssueOf("a".repeat(41))).toBe("tooLong");
  });

  it("提交前归一 NFC：分解序列不报错、按归一后的码点计长", async () => {
    // e + U+0301 两码点 → é 一码点
    expect(displayNameValueOf("e\u0301")).toBe("é");
    expect(await displayNameIssueOf("e\u0301")).toBeNull();
    expect(await displayNameIssueOf("e\u0301".repeat(40))).toBeNull();
  });

  it("首尾空白与非法字符给出可区分的错误原因", async () => {
    expect(await displayNameIssueOf(" alice")).toBe("surroundingWhitespace");
    expect(await displayNameIssueOf("alice ")).toBe("surroundingWhitespace");
    expect(await displayNameIssueOf("a\nb")).toBe("invalidCharacters");
    expect(await displayNameIssueOf("a\u200bb")).toBe("invalidCharacters");
    // ZWJ 联合 emoji / 波斯语 ZWNJ 仍合法（领域白名单）
    expect(await displayNameIssueOf("👨‍👩‍👧‍👦")).toBeNull();
    expect(await displayNameIssueOf("می\u200cروم")).toBeNull();
  });

  it("补丁只带主动变更字段：未改返回 null", () => {
    expect(buildProfileUpdate(subject, draftFromSubject(subject))).toBeNull();
    // 空白 / NFC 差异不算改动
    expect(
      buildProfileUpdate(subject, { ...draftFromSubject(subject), displayName: "  " }),
    ).toBeNull();
    expect(
      buildProfileUpdate(
        { ...subject, displayName: "é" },
        { ...draftFromSubject(subject), displayName: "e\u0301" },
      ),
    ).toBeNull();
  });

  it("昵称变更进补丁；清空昵称发送 displayName:null", () => {
    expect(
      buildProfileUpdate(subject, { ...draftFromSubject(subject), displayName: "Alice" }),
    ).toEqual({ displayName: "Alice" });
    expect(
      buildProfileUpdate(
        { ...subject, displayName: "Alice" },
        { ...draftFromSubject(subject), displayName: "" },
      ),
    ).toEqual({
      displayName: null,
    });
  });

  it("草稿从服务端资料初始化：昵称 null → 空输入框", () => {
    expect(draftFromSubject(subject)).toEqual({
      displayName: "",
      bio: "",
      showTradingStats: true,
      discoverable: true,
    });
    expect(draftFromSubject({ ...subject, displayName: "Alice", bio: "hi" })).toEqual({
      displayName: "Alice",
      bio: "hi",
      showTradingStats: true,
      discoverable: true,
    });
  });
});

describe("简介与公开交易表现（ADR-0247）", () => {
  it("简介 trim 后空 = 清空；超 160 code point 才算超长", async () => {
    expect(bioValueOf("   ")).toBeNull();
    expect(bioValueOf("  hi  ")).toBe("hi");
    expect(await bioIssueOf("x".repeat(160))).toBeNull();
    expect(await bioIssueOf("x".repeat(161))).toBe("tooLong");
    // 每个 emoji 是一个 code point：160 个 emoji 合法
    expect(await bioIssueOf("😀".repeat(160))).toBeNull();
    // 首尾空白不计入长度
    expect(await bioIssueOf(`  ${"x".repeat(160)}  `)).toBeNull();
  });

  it("补丁带简介 / 开关的主动变更；空白简介相对 null 不算改动", () => {
    const base = draftFromSubject(subject);
    expect(buildProfileUpdate(subject, { ...base, bio: "  " })).toBeNull();
    expect(buildProfileUpdate(subject, { ...base, bio: " hello " })).toEqual({ bio: "hello" });
    expect(buildProfileUpdate({ ...subject, bio: "old" }, { ...base, bio: "" })).toEqual({
      bio: null,
    });
    expect(buildProfileUpdate(subject, { ...base, showTradingStats: false })).toEqual({
      showTradingStats: false,
    });
    expect(buildProfileUpdate(subject, { ...base, discoverable: false })).toEqual({
      discoverable: false,
    });
  });
});
