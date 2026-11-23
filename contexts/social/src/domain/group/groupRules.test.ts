import { describe, expect, it } from "vitest";

import { GROUP_ROLES, type GroupRole } from "../social.types";
import { canReadGroupChannel, groupPostDenialOf } from "./groupChannels";
import { isGroupChannelId, isGroupId, normalizeGroupName } from "./groupIdentity";
import { canActOnGroupMember, isGroupStaff } from "./groupRoles";

describe("角色梯子：高一级才能处置低一级", () => {
  const cases: readonly [GroupRole, GroupRole, boolean][] = [
    ["owner", "admin", true],
    ["owner", "owner", false],
    ["admin", "moderator", true],
    ["admin", "admin", false],
    ["admin", "owner", false],
    ["moderator", "member", true],
    ["moderator", "moderator", false],
    ["member", "member", false],
    ["member", "moderator", false],
  ];
  it.each(cases)("%s 处置 %s → %s", (actor, target, allowed) => {
    expect(canActOnGroupMember(actor, target)).toBe(allowed);
  });

  it("moderator 及以上是 staff", () => {
    expect(GROUP_ROLES.filter(isGroupStaff)).toEqual(["owner", "admin", "moderator"]);
  });
});

describe("频道受众：谁能读", () => {
  it("members 受众：成员与访客都能读", () => {
    expect(canReadGroupChannel({ kind: "viewer" }, "members")).toBe(true);
    expect(canReadGroupChannel({ kind: "member", role: "member" }, "members")).toBe(true);
  });

  it("staff 受众：只有 moderator 及以上", () => {
    expect(canReadGroupChannel({ kind: "viewer" }, "staff")).toBe(false);
    expect(canReadGroupChannel({ kind: "member", role: "member" }, "staff")).toBe(false);
    expect(canReadGroupChannel({ kind: "member", role: "moderator" }, "staff")).toBe(true);
  });
});

describe("发言资格（R1）", () => {
  const open = { audience: "members", postPolicy: "everyone", archived: false } as const;

  it("成员在普通频道放行", () => {
    expect(groupPostDenialOf({ ...open, role: "member" })).toBeNull();
  });

  it("非成员（访客 / 已退出）被拒 NOT_MEMBER", () => {
    expect(groupPostDenialOf({ ...open, role: null })).toBe("NOT_MEMBER");
  });

  it("公告频道：member 被拒 CHANNEL_READ_ONLY，moderator 放行", () => {
    const announcements = { ...open, postPolicy: "staff" } as const;
    expect(groupPostDenialOf({ ...announcements, role: "member" })).toBe("CHANNEL_READ_ONLY");
    expect(groupPostDenialOf({ ...announcements, role: "moderator" })).toBeNull();
  });

  it("staff 频道：member 读不到也就发不了", () => {
    expect(groupPostDenialOf({ ...open, audience: "staff", role: "member" })).toBe("NOT_MEMBER");
    expect(groupPostDenialOf({ ...open, audience: "staff", role: "admin" })).toBeNull();
  });

  it("归档群对谁都只读，优先于成员资格", () => {
    expect(groupPostDenialOf({ ...open, archived: true, role: "owner" })).toBe("GROUP_ARCHIVED");
    expect(groupPostDenialOf({ ...open, archived: true, role: null })).toBe("GROUP_ARCHIVED");
  });
});

describe("群标识与群名", () => {
  it("群 ID = grp_ + ULID，频道 ID = ch_ + ULID", () => {
    expect(isGroupId("grp_01KS1G1A0000000000000000AB")).toBe(true);
    expect(isGroupId("grp_01ksigla0000000000000000ab")).toBe(false);
    expect(isGroupId("dm_abc")).toBe(false);
    expect(isGroupChannelId("ch_01KS1G1A0000000000000000AB")).toBe(true);
    expect(isGroupChannelId("grp_01KS1G1A0000000000000000AB")).toBe(false);
  });

  it("群名去首尾空白、1–40 码点、拒不可见字符", () => {
    expect(normalizeGroupName("  BTC 多头  ")).toBe("BTC 多头");
    expect(normalizeGroupName("")).toBeNull();
    expect(normalizeGroupName("   ")).toBeNull();
    expect(normalizeGroupName("a".repeat(40))).toBe("a".repeat(40));
    expect(normalizeGroupName("a".repeat(41))).toBeNull();
    expect(normalizeGroupName("😀".repeat(40))).toBe("😀".repeat(40));
    expect(normalizeGroupName("Sigla\u200bOfficial")).toBeNull();
    expect(normalizeGroupName(42)).toBeNull();
  });
});
