import { describe, expect, it } from "vitest";

import type { GroupReportView } from "../value-objects/groupProtocol";
import {
  groupBlockedTermDraftIssueOf,
  groupInviteLinkStatusOf,
  groupLinkHostDraftIssueOf,
  groupMemberActionsOf,
  groupMemberGroupsOf,
  groupMuteDurationsOf,
  groupReportCardsOf,
  groupReportTargetOf,
  groupRuleLinesOf,
  groupSecondsUntil,
  groupSettingsSectionsOf,
  groupTimeoutSecondsOf,
} from "./groupSettingsPanel";

const keys = (input: Parameters<typeof groupSettingsSectionsOf>[0]) =>
  groupSettingsSectionsOf(input).map((section) => `${section.group}:${section.key}`);

describe("groupSettingsSectionsOf", () => {
  it("自建私密群 owner 看到全部七个分区，按 Group / Access / Safety 分组", () => {
    expect(keys({ role: "owner", origin: "user", visibility: "private" })).toEqual([
      "group:profile",
      "group:channels",
      "group:members",
      "access:invites",
      "access:requests",
      "safety:moderation",
      "safety:reports",
    ]);
  });

  it("普通成员只有 Profile / Members / Invites", () => {
    expect(keys({ role: "member", origin: "user", visibility: "private" })).toEqual([
      "group:profile",
      "group:members",
      "access:invites",
    ]);
  });

  it("moderator 加 Join requests、Moderation、Reports，但没有 Channels", () => {
    expect(keys({ role: "moderator", origin: "user", visibility: "private" })).toEqual([
      "group:profile",
      "group:members",
      "access:invites",
      "access:requests",
      "safety:moderation",
      "safety:reports",
    ]);
  });

  it("公开群没有 Join requests", () => {
    expect(keys({ role: "admin", origin: "user", visibility: "public" })).not.toContain(
      "access:requests",
    );
  });

  it("自动群：用户最高按 moderator 算，没有 Channels / Invites / Reports", () => {
    expect(keys({ role: "owner", origin: "asset", visibility: "public" })).toEqual([
      "group:profile",
      "group:members",
      "safety:moderation",
    ]);
    expect(keys({ role: "member", origin: "outcome", visibility: "public" })).toEqual([
      "group:profile",
      "group:members",
    ]);
  });
});

describe("groupMemberActionsOf", () => {
  const user = { origin: "user" as const };
  it("目标正在禁言：禁言后面多一个解除禁言（SIGLA-2334）", () => {
    expect(
      groupMemberActionsOf({
        ...user,
        actorRole: "moderator",
        targetRole: "member",
        isSelf: false,
        targetMuted: true,
      })?.moderation,
    ).toEqual(["mute", "unmute"]);
    expect(
      groupMemberActionsOf({
        ...user,
        actorRole: "owner",
        targetRole: "member",
        isSelf: false,
        targetMuted: true,
      })?.moderation,
    ).toEqual(["mute", "unmute", "kick", "ban"]);
  });
  it("owner 对普通成员：任 moderator、转让；禁言、移出、封禁", () => {
    expect(
      groupMemberActionsOf({ ...user, actorRole: "owner", targetRole: "member", isSelf: false }),
    ).toEqual({ roles: ["make-moderator", "transfer"], moderation: ["mute", "kick", "ban"] });
  });
  it("owner 对 moderator：撤 moderator、升 admin、转让", () => {
    expect(
      groupMemberActionsOf({ ...user, actorRole: "owner", targetRole: "moderator", isSelf: false })
        ?.roles,
    ).toEqual(["remove-moderator", "make-admin", "transfer"]);
  });
  it("owner 对 admin：撤 admin、转让", () => {
    expect(
      groupMemberActionsOf({ ...user, actorRole: "owner", targetRole: "admin", isSelf: false })
        ?.roles,
    ).toEqual(["remove-admin", "transfer"]);
  });
  it("admin 对 moderator：只能撤 moderator，不能升 admin 或转让", () => {
    expect(
      groupMemberActionsOf({ ...user, actorRole: "admin", targetRole: "moderator", isSelf: false }),
    ).toEqual({ roles: ["remove-moderator"], moderation: ["mute", "kick", "ban"] });
  });
  it("moderator 对成员只能禁言", () => {
    expect(
      groupMemberActionsOf({
        ...user,
        actorRole: "moderator",
        targetRole: "member",
        isSelf: false,
      }),
    ).toEqual({ roles: [], moderation: ["mute"] });
  });
  it("同级、向上、自己、普通成员都没有菜单", () => {
    expect(
      groupMemberActionsOf({ ...user, actorRole: "admin", targetRole: "admin", isSelf: false }),
    ).toBeNull();
    expect(
      groupMemberActionsOf({ ...user, actorRole: "moderator", targetRole: "owner", isSelf: false }),
    ).toBeNull();
    expect(
      groupMemberActionsOf({ ...user, actorRole: "owner", targetRole: "member", isSelf: true }),
    ).toBeNull();
    expect(
      groupMemberActionsOf({ ...user, actorRole: "member", targetRole: "member", isSelf: false }),
    ).toBeNull();
  });
  it("自动群 owner 按 moderator 算：只能禁言普通成员", () => {
    expect(
      groupMemberActionsOf({
        origin: "asset",
        actorRole: "owner",
        targetRole: "member",
        isSelf: false,
      }),
    ).toEqual({ roles: [], moderation: ["mute"] });
  });
});

describe("groupMuteDurationsOf", () => {
  it("moderator 四档，admin 及以上多 28 天", () => {
    expect(groupMuteDurationsOf("moderator")).toEqual([600, 3_600, 86_400, 604_800]);
    expect(groupMuteDurationsOf("admin")).toEqual([600, 3_600, 86_400, 604_800, 2_419_200]);
  });
});

describe("groupLinkHostDraftIssueOf", () => {
  it("合法新域名无问题，并规范化", () => {
    expect(groupLinkHostDraftIssueOf(["dune.com"], " CoinGlass.com ")).toEqual({
      issue: null,
      host: "coinglass.com",
      allowedBy: null,
    });
  });
  it("带协议 / 空格的不是域名", () => {
    expect(groupLinkHostDraftIssueOf([], "hyperliquid claims").issue).toBe("invalid");
    expect(groupLinkHostDraftIssueOf([], "https://dune.com/x").issue).toBe("invalid");
  });
  it("短链 / 邀请链接域名拒绝", () => {
    expect(groupLinkHostDraftIssueOf([], "t.me").issue).toBe("blocked");
  });
  it("平台或本群已有的算 exists", () => {
    expect(groupLinkHostDraftIssueOf([], "hyperliquid.xyz").issue).toBe("exists");
    expect(groupLinkHostDraftIssueOf(["dune.com"], "dune.com").issue).toBe("exists");
  });
  it("满 100 条算 limit", () => {
    const full = Array.from({ length: 100 }, (_, i) => `site${i}.com`);
    expect(groupLinkHostDraftIssueOf(full, "new.com").issue).toBe("limit");
  });
});

describe("groupBlockedTermDraftIssueOf", () => {
  it("新词无问题，去首尾空格", () => {
    expect(groupBlockedTermDraftIssueOf(["pump*"], "  rug pull ")).toEqual({
      issue: null,
      term: "rug pull",
    });
  });
  it("超 200 字算 invalid", () => {
    expect(groupBlockedTermDraftIssueOf([], "a".repeat(201)).issue).toBe("invalid");
  });
  it("只有 * 算 wildcard", () => {
    expect(groupBlockedTermDraftIssueOf([], "**").issue).toBe("wildcard");
  });
  it("大小写不同也算重复", () => {
    expect(groupBlockedTermDraftIssueOf(["presale"], "Presale").issue).toBe("duplicate");
  });
  it("满 500 条算 limit", () => {
    const full = Array.from({ length: 500 }, (_, i) => `w${i}`);
    expect(groupBlockedTermDraftIssueOf(full, "new").issue).toBe("limit");
  });
});

describe("groupInviteLinkStatusOf", () => {
  const base = {
    token: "t",
    createdBy: "u",
    createdAt: "2026-11-01T00:00:00.000Z",
    expiresAt: null,
    maxUses: null,
    uses: 0,
    revokedAt: null,
    active: true,
  };
  const now = Date.parse("2026-11-10T00:00:00.000Z");
  it("可用 = active", () => {
    expect(groupInviteLinkStatusOf(base, now)).toBe("active");
  });
  it("撤销优先于过期", () => {
    expect(
      groupInviteLinkStatusOf(
        {
          ...base,
          active: false,
          revokedAt: "2026-11-06T00:00:00.000Z",
          expiresAt: "2026-11-08T00:00:00.000Z",
        },
        now,
      ),
    ).toBe("revoked");
  });
  it("过期", () => {
    expect(
      groupInviteLinkStatusOf(
        { ...base, active: false, expiresAt: "2026-11-08T00:00:00.000Z" },
        now,
      ),
    ).toBe("expired");
  });
  it("用完", () => {
    expect(groupInviteLinkStatusOf({ ...base, active: false, maxUses: 1, uses: 1 }, now)).toBe(
      "used-up",
    );
  });
});

describe("groupReportCardsOf", () => {
  const report = (overrides: Partial<GroupReportView>): GroupReportView => ({
    reportId: "r",
    targetKind: "group_message",
    targetUserId: "u_sam",
    targetGroupId: "g",
    targetChannelId: "ch",
    targetMessageId: "m1",
    reason: "spam",
    detail: null,
    evidence: null,
    status: "open",
    createdAt: "2026-11-10T10:00:00.000Z",
    resolvedAt: null,
    opsOnly: false,
    reporterNumber: 1,
    handled: null,
    siglaReviewing: false,
    ...overrides,
  });

  it("同一条消息的多份举报合成一张卡：人数、原因分布、匿名备注、首末时间", () => {
    const cards = groupReportCardsOf([
      report({
        reportId: "a",
        reason: "scam",
        opsOnly: true,
        reporterNumber: 1,
        createdAt: "2026-11-10T10:00:00.000Z",
      }),
      report({
        reportId: "b",
        reason: "spam",
        reporterNumber: 2,
        detail: "Same fake link",
        createdAt: "2026-11-10T10:05:00.000Z",
      }),
      report({
        reportId: "c",
        reason: "scam",
        opsOnly: true,
        reporterNumber: 3,
        createdAt: "2026-11-10T10:15:00.000Z",
      }),
    ]);
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({
      reportIds: ["a", "b", "c"],
      reasons: [
        { reason: "scam", count: 2 },
        { reason: "spam", count: 1 },
      ],
      notes: [{ reporterNumber: 2, detail: "Same fake link" }],
      firstAt: "2026-11-10T10:00:00.000Z",
      latestAt: "2026-11-10T10:15:00.000Z",
      priority: true,
    });
  });

  it("不同目标分开，最近被举报的排前面；用户举报按被举报人聚合", () => {
    const cards = groupReportCardsOf([
      report({ reportId: "m", createdAt: "2026-11-10T09:00:00.000Z" }),
      report({
        reportId: "u1",
        targetKind: "user",
        targetMessageId: null,
        targetUserId: "u_whale",
        createdAt: "2026-11-10T11:00:00.000Z",
      }),
      report({
        reportId: "u2",
        targetKind: "user",
        targetMessageId: null,
        targetUserId: "u_whale",
        createdAt: "2026-11-10T08:00:00.000Z",
      }),
    ]);
    expect(cards.map((card) => card.reportIds)).toEqual([["u2", "u1"], ["m"]]);
  });
});

describe("groupSecondsUntil", () => {
  it("未来时刻回剩余秒数（向上取整），过去 / 坏值 / 缺省回 null", () => {
    const now = Date.parse("2026-11-13T10:00:00.000Z");
    expect(groupSecondsUntil("2026-11-13T10:01:30.200Z", now)).toBe(91);
    expect(groupSecondsUntil("2026-11-13T09:00:00.000Z", now)).toBeNull();
    expect(groupSecondsUntil("nope", now)).toBeNull();
    expect(groupSecondsUntil(null, now)).toBeNull();
  });
});

describe("groupTimeoutSecondsOf", () => {
  it("禁言时长 = 到期 − 处置时刻；没有到期回 null", () => {
    expect(groupTimeoutSecondsOf("2026-11-13T10:00:00.000Z", "2026-11-14T10:00:00.000Z")).toBe(
      86_400,
    );
    expect(groupTimeoutSecondsOf("2026-11-13T10:00:00.000Z", null)).toBeNull();
  });
});

describe("groupMemberGroupsOf", () => {
  const m = (userId: string, role: "owner" | "admin" | "moderator" | "member") => ({
    userId,
    role,
    joinedAt: "2026-11-01T00:00:00.000Z",
  });
  it("按 staff / 普通成员分组；staff 人数优先用服务端首页带回的", () => {
    const groups = groupMemberGroupsOf(
      [m("o", "owner"), m("x", "member"), m("d", "moderator")],
      5,
      12,
    );
    expect(groups.staff.map((x) => x.userId)).toEqual(["o", "d"]);
    expect(groups.members.map((x) => x.userId)).toEqual(["x"]);
    expect(groups.staffCount).toBe(5);
    expect(groups.memberCount).toBe(7);
  });
  it("服务端没带 staff 人数时按已加载的算", () => {
    expect(groupMemberGroupsOf([m("o", "owner")], null, 3)).toMatchObject({
      staffCount: 1,
      memberCount: 2,
    });
  });
});

describe("groupLinkHostDraftIssueOf · exists 来源", () => {
  it("平台白名单里的标 sigla，本群加过的标 group", () => {
    expect(groupLinkHostDraftIssueOf([], "docs.hyperliquid.xyz")).toMatchObject({
      issue: "exists",
      allowedBy: "sigla",
    });
    expect(groupLinkHostDraftIssueOf(["dune.com"], "dune.com")).toMatchObject({
      issue: "exists",
      allowedBy: "group",
    });
  });
});

describe("groupRuleLinesOf", () => {
  it("去掉行首编号与项目符号、丢空行；空 / 缺省 = 空表", () => {
    expect(
      groupRuleLinesOf("1. No paid signals.\n\n2) Be kind\n- Stay on topic\n• No spam"),
    ).toEqual(["No paid signals.", "Be kind", "Stay on topic", "No spam"]);
    expect(groupRuleLinesOf(null)).toEqual([]);
  });
});

describe("groupReportTargetOf", () => {
  const base = {
    key: "k",
    targetChannelId: null,
    targetMessageId: null,
    reportIds: ["r1"],
    reasons: [],
    notes: [],
    firstAt: "2026-11-13T00:00:00.000Z",
    latestAt: "2026-11-13T00:00:00.000Z",
    priority: false,
  } as const;
  it("消息举报取证据里的作者；用户举报取被举报人；群举报为空", () => {
    const evidence = { senderId: "author" } as unknown as NonNullable<
      Parameters<typeof groupReportTargetOf>[0]["evidence"]
    >;
    expect(
      groupReportTargetOf({ ...base, targetKind: "group_message", targetUserId: null, evidence }),
    ).toEqual({ userId: "author", isMessage: true });
    expect(
      groupReportTargetOf({ ...base, targetKind: "user", targetUserId: "u1", evidence: null }),
    ).toEqual({ userId: "u1", isMessage: false });
    expect(
      groupReportTargetOf({ ...base, targetKind: "group", targetUserId: null, evidence: null }),
    ).toEqual({ userId: "", isMessage: false });
  });
});
