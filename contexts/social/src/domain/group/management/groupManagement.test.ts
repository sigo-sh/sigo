import { describe, expect, it } from "vitest";

import type { GroupRole } from "../../social.types";
import {
  canAssignGroupRole,
  canDissolveGroup,
  canManageGroupModeration,
  canManageGroupSettings,
  canTransferGroupOwnership,
  groupChannelNameTaken,
  normalizeGroupChannelName,
} from "./groupManagement";

const roles: readonly GroupRole[] = ["owner", "admin", "moderator", "member"];

describe("群管理权限矩阵（ADR-0278 §5）", () => {
  it("群资料 / 频道 / 审核设置：admin 及以上，moderator 与成员不行", () => {
    expect(roles.map(canManageGroupSettings)).toEqual([true, true, false, false]);
    expect(roles.map(canManageGroupModeration)).toEqual([true, true, false, false]);
    expect(canManageGroupSettings(null)).toBe(false);
  });

  it("admin 任免 moderator / 撤成成员；不能任命 admin、不能动 admin", () => {
    expect(
      canAssignGroupRole({
        actorId: "a",
        actorRole: "admin",
        targetUserId: "b",
        targetRole: "member",
        nextRole: "moderator",
      }),
    ).toBe(true);
    expect(
      canAssignGroupRole({
        actorId: "a",
        actorRole: "admin",
        targetUserId: "b",
        targetRole: "moderator",
        nextRole: "member",
      }),
    ).toBe(true);
    // 任命 admin 只有 owner 能做。
    expect(
      canAssignGroupRole({
        actorId: "a",
        actorRole: "admin",
        targetUserId: "b",
        targetRole: "member",
        nextRole: "admin",
      }),
    ).toBe(false);
    // admin 不能动另一个 admin。
    expect(
      canAssignGroupRole({
        actorId: "a",
        actorRole: "admin",
        targetUserId: "b",
        targetRole: "admin",
        nextRole: "member",
      }),
    ).toBe(false);
  });

  it("owner 能任命 admin / moderator、撤 admin；不能动自己或别的 owner", () => {
    expect(
      canAssignGroupRole({
        actorId: "a",
        actorRole: "owner",
        targetUserId: "b",
        targetRole: "member",
        nextRole: "admin",
      }),
    ).toBe(true);
    expect(
      canAssignGroupRole({
        actorId: "a",
        actorRole: "owner",
        targetUserId: "b",
        targetRole: "admin",
        nextRole: "member",
      }),
    ).toBe(true);
    expect(
      canAssignGroupRole({
        actorId: "a",
        actorRole: "owner",
        targetUserId: "a",
        targetRole: "owner",
        nextRole: "member",
      }),
    ).toBe(false);
    expect(
      canAssignGroupRole({
        actorId: "a",
        actorRole: "owner",
        targetUserId: "b",
        targetRole: "owner",
        nextRole: "admin",
      }),
    ).toBe(false);
  });

  it("moderator / 成员不能任免；目标已不是成员按拒绝处理", () => {
    for (const actorRole of ["moderator", "member"] as const)
      expect(
        canAssignGroupRole({
          actorId: "a",
          actorRole,
          targetUserId: "b",
          targetRole: "member",
          nextRole: "moderator",
        }),
      ).toBe(false);
    expect(
      canAssignGroupRole({
        actorId: "a",
        actorRole: "admin",
        targetUserId: "b",
        targetRole: null,
        nextRole: "moderator",
      }),
    ).toBe(false);
  });

  it("转让与解散只归自建群 owner", () => {
    expect(canTransferGroupOwnership("owner", "user")).toBe(true);
    expect(canTransferGroupOwnership("admin", "user")).toBe(false);
    expect(canTransferGroupOwnership("owner", "asset")).toBe(false);
    expect(canDissolveGroup("owner", "user")).toBe(true);
    expect(canDissolveGroup("admin", "user")).toBe(false);
    expect(canDissolveGroup("owner", "outcome")).toBe(false);
  });
});

describe("频道名（ADR-0278 §6）", () => {
  it("去首尾空白、折叠内部空白、挡控制字符", () => {
    expect(normalizeGroupChannelName("  general   chat ")).toBe("general chat");
    expect(normalizeGroupChannelName("ann\u0000ouncements")).toBe("announcements");
    expect(normalizeGroupChannelName("   ")).toBeNull();
    expect(normalizeGroupChannelName("")).toBeNull();
    expect(normalizeGroupChannelName(42)).toBeNull();
  });

  it("上限 40 字", () => {
    expect(normalizeGroupChannelName("a".repeat(40))).toBe("a".repeat(40));
    expect(normalizeGroupChannelName("a".repeat(41))).toBeNull();
  });

  it("同名（忽略大小写）不能重复，改名时排除自己", () => {
    const channels = [
      { channelId: "c1", name: "General" },
      { channelId: "c2", name: "staff" },
    ];
    expect(groupChannelNameTaken(channels, "general")).toBe(true);
    expect(groupChannelNameTaken(channels, "General", "c1")).toBe(false);
    expect(groupChannelNameTaken(channels, "general", "c2")).toBe(true);
    expect(groupChannelNameTaken(channels, "trades")).toBe(false);
  });
});
