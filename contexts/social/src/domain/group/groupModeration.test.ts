// 群内处置权限矩阵（ADR-0278 §5 §8、ADR-0282 §4，SIGLA-2305）：纯函数，覆盖「高一级才能处置低一级」与禁言上限。
import { describe, expect, it } from "vitest";

import type { GroupMessageView } from "../value-objects/groupProtocol";
import {
  foldGroupHeldMessage,
  GROUP_ADMIN_TIMEOUT_MAX_SECONDS,
  GROUP_AUTOMOD_MUTE_SECONDS,
  GROUP_MODERATOR_TIMEOUT_MAX_SECONDS,
  groupModerationDenial,
  groupTimeoutLimitSeconds,
  groupTimeoutUntil,
  type GroupModerationActor,
} from "./groupModeration";

const owner: GroupModerationActor = { kind: "member", userId: "u-owner", role: "owner" };
const admin: GroupModerationActor = { kind: "member", userId: "u-admin", role: "admin" };
const moderator: GroupModerationActor = { kind: "member", userId: "u-mod", role: "moderator" };
const member: GroupModerationActor = { kind: "member", userId: "u-member", role: "member" };
const operator: GroupModerationActor = {
  kind: "operator",
  userId: "persona-1",
  operatorId: "ops-1",
  via: "persona",
};
const system: GroupModerationActor = { kind: "system", userId: "automod" };

describe("消息处置", () => {
  it("moderator 能删 / 标待审成员的消息，不能处置同级或更高", () => {
    expect(
      groupModerationDenial({
        action: "message_remove",
        actor: moderator,
        targetRole: "member",
        targetUserId: "u-member",
      }),
    ).toBeNull();
    expect(
      groupModerationDenial({
        action: "message_hold",
        actor: moderator,
        targetRole: "member",
        targetUserId: "u-member",
      }),
    ).toBeNull();
    // moderator 不能处置 moderator（ADR-0278 §5）。
    expect(
      groupModerationDenial({
        action: "message_remove",
        actor: moderator,
        targetRole: "moderator",
        targetUserId: "u-other-mod",
      }),
    ).toBe("FORBIDDEN");
    // admin 不能处置 owner。
    expect(
      groupModerationDenial({
        action: "message_remove",
        actor: admin,
        targetRole: "owner",
        targetUserId: "u-owner",
      }),
    ).toBe("FORBIDDEN");
    // owner 能处置 admin。
    expect(
      groupModerationDenial({
        action: "message_remove",
        actor: owner,
        targetRole: "admin",
        targetUserId: "u-admin",
      }),
    ).toBeNull();
    // 普通成员不能删别人的消息。
    expect(
      groupModerationDenial({
        action: "message_remove",
        actor: member,
        targetRole: "member",
        targetUserId: "u-other",
      }),
    ).toBe("FORBIDDEN");
    // 作者已不是成员（targetRole null）：staff 仍能删。
    expect(
      groupModerationDenial({ action: "message_remove", actor: moderator, targetRole: null }),
    ).toBeNull();
  });

  it("不能处置自己", () => {
    expect(
      groupModerationDenial({
        action: "message_remove",
        actor: moderator,
        targetRole: "moderator",
        targetUserId: "u-mod",
      }),
    ).toBe("FORBIDDEN");
  });
});

describe("禁言上限", () => {
  it("moderator ≤ 7 天，admin / owner / 运营 ≤ 28 天", () => {
    expect(groupTimeoutLimitSeconds(moderator)).toBe(GROUP_MODERATOR_TIMEOUT_MAX_SECONDS);
    expect(groupTimeoutLimitSeconds(admin)).toBe(GROUP_ADMIN_TIMEOUT_MAX_SECONDS);
    expect(groupTimeoutLimitSeconds(owner)).toBe(GROUP_ADMIN_TIMEOUT_MAX_SECONDS);
    expect(groupTimeoutLimitSeconds(operator)).toBe(GROUP_ADMIN_TIMEOUT_MAX_SECONDS);
    expect(groupTimeoutLimitSeconds(system)).toBe(GROUP_AUTOMOD_MUTE_SECONDS);
    expect(groupTimeoutLimitSeconds(member)).toBeNull();
  });

  it("moderator 能禁言普通成员，不能禁言 moderator；超上限回 BAD_REQUEST", () => {
    expect(
      groupModerationDenial({
        action: "member_timeout",
        actor: moderator,
        targetRole: "member",
        targetUserId: "u-member",
        durationSeconds: GROUP_MODERATOR_TIMEOUT_MAX_SECONDS,
      }),
    ).toBeNull();
    expect(
      groupModerationDenial({
        action: "member_timeout",
        actor: moderator,
        targetRole: "member",
        targetUserId: "u-member",
        durationSeconds: GROUP_MODERATOR_TIMEOUT_MAX_SECONDS + 1,
      }),
    ).toBe("BAD_REQUEST");
    expect(
      groupModerationDenial({
        action: "member_timeout",
        actor: admin,
        targetRole: "member",
        targetUserId: "u-member",
        durationSeconds: GROUP_MODERATOR_TIMEOUT_MAX_SECONDS + 1,
      }),
    ).toBeNull();
    expect(
      groupModerationDenial({
        action: "member_timeout",
        actor: moderator,
        targetRole: "moderator",
        targetUserId: "u-other-mod",
        durationSeconds: 600,
      }),
    ).toBe("FORBIDDEN");
    // 时长下限 60 秒。
    expect(
      groupModerationDenial({
        action: "member_timeout",
        actor: moderator,
        targetRole: "member",
        targetUserId: "u-member",
        durationSeconds: 59,
      }),
    ).toBe("BAD_REQUEST");
  });

  it("被禁言者收到带期限的通知时刻", () => {
    expect(groupTimeoutUntil(Date.parse("2026-11-12T00:00:00.000Z"), 600)).toBe(
      "2026-11-12T00:10:00.000Z",
    );
  });
});

describe("移出 / 封禁 / 解封", () => {
  it("moderator 不能移出，admin 能移出普通成员、不能移出 admin", () => {
    expect(
      groupModerationDenial({
        action: "member_kick",
        actor: moderator,
        targetRole: "member",
        targetUserId: "u-member",
      }),
    ).toBe("FORBIDDEN");
    expect(
      groupModerationDenial({
        action: "member_kick",
        actor: admin,
        targetRole: "member",
        targetUserId: "u-member",
      }),
    ).toBeNull();
    expect(
      groupModerationDenial({
        action: "member_ban",
        actor: admin,
        targetRole: "admin",
        targetUserId: "u-other-admin",
      }),
    ).toBe("FORBIDDEN");
    expect(
      groupModerationDenial({
        action: "member_ban",
        actor: owner,
        targetRole: "admin",
        targetUserId: "u-admin",
      }),
    ).toBeNull();
    // 解封不要求目标当前是成员。
    expect(
      groupModerationDenial({ action: "member_unban", actor: admin, targetRole: null }),
    ).toBeNull();
  });

  it("运营可处置任何人（含自建群 owner），系统只做 AutoMod 禁言与举报自动待审", () => {
    expect(
      groupModerationDenial({
        action: "member_ban",
        actor: operator,
        targetRole: "owner",
        targetUserId: "u-owner",
      }),
    ).toBeNull();
    expect(
      groupModerationDenial({
        action: "message_remove",
        actor: system,
        targetRole: "member",
        targetUserId: "u-member",
      }),
    ).toBe("FORBIDDEN");
    expect(
      groupModerationDenial({
        action: "message_hold",
        actor: system,
        targetRole: "member",
        targetUserId: "u-member",
      }),
    ).toBeNull();
    expect(
      groupModerationDenial({
        action: "member_timeout",
        actor: system,
        targetRole: "member",
        targetUserId: "u-member",
        durationSeconds: GROUP_AUTOMOD_MUTE_SECONDS,
      }),
    ).toBeNull();
    expect(
      groupModerationDenial({
        action: "member_timeout",
        actor: system,
        targetRole: "member",
        targetUserId: "u-member",
        durationSeconds: 601,
      }),
    ).toBe("BAD_REQUEST");
  });
});

describe("慢速模式", () => {
  it("moderator 及以上能开，普通成员不能", () => {
    expect(groupModerationDenial({ action: "slow_mode", actor: moderator })).toBeNull();
    expect(groupModerationDenial({ action: "slow_mode", actor: admin })).toBeNull();
    expect(groupModerationDenial({ action: "slow_mode", actor: member })).toBe("FORBIDDEN");
    expect(groupModerationDenial({ action: "slow_mode", actor: operator })).toBeNull();
  });
});

describe("held 消息折叠", () => {
  const message: GroupMessageView = {
    id: "m1",
    channelId: "c1",
    seq: 1,
    senderId: "author",
    kind: "text",
    body: "buy my token",
    createdAt: "2026-11-12T00:00:00.000Z",
    editedAt: null,
    deletedAt: null,
    moderation: "held",
    replyTo: null,
    reactions: [{ emoji: "👍", userIds: ["viewer"] }],
    mentions: [{ kind: "user", start: 0, end: 5, userId: "viewer" }],
    links: [{ start: 0, end: 5, href: "https://example.com" }],
    attachments: [
      { position: 0, mime: "image/png", size: 10, width: 1, height: 1, url: "https://x" },
    ],
    card: null,
    cardKind: null,
  };

  it("对其他人折叠正文 / 卡片 / 提及 / 链接 / 表情 / 图片；作者本人看原文", () => {
    const other = foldGroupHeldMessage(message, "viewer");
    expect(other).toMatchObject({
      body: null,
      card: null,
      mentions: [],
      links: [],
      reactions: [],
      moderation: "held",
    });
    expect(other.attachments.map((attachment) => attachment.url)).toEqual([null]);
    expect(foldGroupHeldMessage(message, "author")).toEqual(message);
    expect(foldGroupHeldMessage(message, null).body).toBeNull();
    // visible 不受影响。
    expect(foldGroupHeldMessage({ ...message, moderation: "visible" }, "viewer").body).toBe(
      "buy my token",
    );
  });
});
