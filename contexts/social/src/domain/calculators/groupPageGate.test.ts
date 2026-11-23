import { describe, expect, it } from "vitest";

import type { GroupNoticeView, SocialSystemNotificationView } from "../value-objects/groupProtocol";
import {
  groupAppealSummaryOf,
  groupFlagOf,
  groupPageGateOf,
  groupPageIsBare,
  groupSystemBannersOf,
} from "./groupPageGate";
import type { GroupNoticeBanner } from "./groupThreadStatus";

function notice(overrides: Partial<GroupNoticeView> = {}): GroupNoticeView {
  return {
    noticeId: "n1",
    kind: "ban",
    reason: "spam",
    expiresAt: null,
    appealable: true,
    appealDeadline: "2026-11-17T00:00:00.000Z",
    appealStatus: "available",
    channelId: null,
    seq: null,
    createdAt: "2026-11-10T08:00:00.000Z",
    ...overrides,
  };
}

function banner(n: GroupNoticeView): GroupNoticeBanner {
  return { notice: n, secondsLeft: null, mutedMinutes: null, appeal: "available" };
}

describe("群标识（ADR-0282 §7）", () => {
  it("诈骗优先于冒充；都没挂 = null", () => {
    expect(groupFlagOf({ scam: true, impersonation: true })).toBe("scam");
    expect(groupFlagOf({ scam: false, impersonation: true })).toBe("impersonation");
    expect(groupFlagOf({})).toBeNull();
    expect(groupFlagOf(null)).toBeNull();
  });
});

describe("群页的门（照 *-group-gates 稿）", () => {
  const member = { banned: false, myRole: "member", visibility: "public" } as const;

  it("不存在 / 私密群对非成员同答 not-found，只留群头", () => {
    const gate = groupPageGateOf({ status: "not-found", view: null, notices: [] });
    expect(gate).toEqual({ kind: "not-found" });
    expect(groupPageIsBare(gate)).toBe(true);
  });

  it("被封禁：面板带封禁那条通知", () => {
    const ban = banner(notice());
    const kick = banner(notice({ noticeId: "n2", kind: "kick" }));
    const gate = groupPageGateOf({
      status: "ready",
      view: { ...member, banned: true, myRole: null },
      notices: [kick, ban],
    });
    expect(gate).toEqual({ kind: "sanctioned", sanction: "ban", banner: ban });
    expect(groupPageIsBare(gate)).toBe(true);
  });

  it("被移出私密群：只留群头 + 移出那条通知；公开群被移出仍是正常群页（可读、可重新加入）", () => {
    const kick = banner(notice({ kind: "kick" }));
    expect(
      groupPageGateOf({
        status: "ready",
        view: { banned: false, myRole: null, visibility: "private" },
        notices: [kick],
      }),
    ).toEqual({ kind: "sanctioned", sanction: "kick", banner: kick });
    expect(
      groupPageGateOf({
        status: "ready",
        view: { banned: false, myRole: null, visibility: "public" },
        notices: [kick],
      }),
    ).toEqual({ kind: "open" });
  });

  it("旧服务端没下发通知：面板照常，banner 为 null", () => {
    expect(
      groupPageGateOf({ status: "ready", view: { ...member, banned: true }, notices: [] }),
    ).toEqual({ kind: "sanctioned", sanction: "ban", banner: null });
  });

  it("成员 / 加载中 = open", () => {
    expect(groupPageGateOf({ status: "ready", view: member, notices: [] })).toEqual({
      kind: "open",
    });
    expect(groupPageGateOf({ status: "loading", view: null, notices: [] })).toEqual({
      kind: "open",
    });
  });
});

describe("申诉摘要（ADR-0282 §5，照 *-group-appeal 稿）", () => {
  const selfBuilt = { origin: "user", official: false } as const;

  it("自建群 staff 的处置由本群 admin 复核", () => {
    expect(groupAppealSummaryOf(selfBuilt, notice({ kind: "kick" }), null)).toEqual({
      decision: { kind: "kick" },
      reason: "spam",
      at: "2026-11-10T08:00:00.000Z",
      reviewer: "group-admins",
    });
  });

  it("AutoMod / 社交撤权 / 自动群 / 官方群的处置由 Sigla 复核", () => {
    const automod = notice({
      kind: "timeout",
      reason: "automod",
      expiresAt: "2026-11-10T08:10:00.000Z",
    });
    expect(groupAppealSummaryOf(selfBuilt, automod, 10)).toMatchObject({
      decision: { kind: "muted-for", minutes: 10 },
      reviewer: "sigla",
    });
    expect(
      groupAppealSummaryOf(selfBuilt, notice({ kind: "social_suspended" }), null).reviewer,
    ).toBe("sigla");
    expect(groupAppealSummaryOf({ origin: "asset", official: true }, notice(), null).reviewer).toBe(
      "sigla",
    );
    expect(groupAppealSummaryOf({ origin: "user", official: true }, notice(), null).reviewer).toBe(
      "sigla",
    );
  });

  it("人工禁言写到期时刻；坏时刻退回不带期限", () => {
    expect(
      groupAppealSummaryOf(
        selfBuilt,
        notice({ kind: "timeout", expiresAt: "2026-11-10T16:40:00.000Z" }),
        null,
      ).decision,
    ).toEqual({ kind: "muted-until", until: "2026-11-10T16:40:00.000Z" });
    expect(
      groupAppealSummaryOf(selfBuilt, notice({ kind: "timeout", expiresAt: "bad" }), null).decision,
    ).toEqual({ kind: "muted" });
  });
});

describe("系统通知横幅（举报结果 / 申诉成立）", () => {
  function n(overrides: Partial<SocialSystemNotificationView>): SocialSystemNotificationView {
    return {
      notificationId: "s1",
      kind: "report_result",
      groupId: "g1",
      subjectId: "r1",
      outcome: "actioned",
      createdAt: "2026-11-10T08:00:00.000Z",
      readAt: null,
      ...overrides,
    };
  }

  it("只取本群未读：举报已处理 / 未发现违规 / 申诉成立；驳回不重复", () => {
    expect(
      groupSystemBannersOf(
        [
          n({ notificationId: "a" }),
          n({ notificationId: "b", groupId: "g2" }),
          n({ notificationId: "c", readAt: "2026-11-10T09:00:00.000Z" }),
          n({ notificationId: "d", kind: "appeal_result", outcome: "rejected" }),
          n({ notificationId: "e", kind: "appeal_result", outcome: "accepted" }),
        ],
        "g1",
      ),
    ).toEqual([
      { notificationId: "a", kind: "report-actioned" },
      { notificationId: "e", kind: "appeal-upheld" },
    ]);
  });

  it("至多两条", () => {
    expect(
      groupSystemBannersOf(
        [
          n({ notificationId: "a" }),
          n({ notificationId: "b", outcome: "no_violation" }),
          n({ notificationId: "c" }),
        ],
        "g1",
      ),
    ).toEqual([
      { notificationId: "a", kind: "report-actioned" },
      { notificationId: "b", kind: "report-no-violation" },
    ]);
  });
});
