import { beforeEach, describe, expect, it } from "vitest";

import {
  GROUP_ADMIN_TIMEOUT_MAX_SECONDS,
  GROUP_MODERATOR_TIMEOUT_MAX_SECONDS,
} from "../../../domain/group/groupModeration";
import { GROUP_REPORT_HANDLED_WINDOW_MS } from "../../../domain/group/moderation/groupReportQueue";
import type { ContentReport } from "../../../domain/reports/contentReports";
import type { ContentAppeal, ContentDisposition } from "../../../domain/reports/dispositions";
import type { GroupRole } from "../../../domain/social.types";
import { COMMUNITY_TERMS_VERSION, DEFAULT_SOCIAL_SETTINGS } from "../../../domain/socialSettings";
import { createFakeGroupHost, type FakeGroupHost } from "../../../testing/fakeGroupHost";
import {
  createFakeContentReports,
  createFakeModerationAppeals,
  createFakeReportNotifier,
  type FakeContentReports,
  type FakeModerationAppeals,
} from "../../../testing/fakeModerationStores";
import {
  createFakeSocialStanding,
  type FakeSocialStanding,
} from "../../../testing/fakeSocialStanding";
import { resolveAppeal } from "../../moderation/appeals";
import { createGroupEntry, type GroupEntryService } from "../entry/groupEntry";
import { createGroupViewPresenter } from "../entry/groupViewPresenter";
import { unwrap } from "../groupOutcome";
import {
  createGroupModeration,
  type GroupModerationService,
  type GroupStaffDispositionInput,
} from "./groupModerationService";

const NOW = "2026-11-17T00:00:00.000Z";
const NOW_MS = Date.parse(NOW);
const DAY_MS = 24 * 60 * 60 * 1000;

let standing: FakeSocialStanding;
let groups: FakeGroupHost;
let reports: FakeContentReports;
let appeals: FakeModerationAppeals;
let entry: GroupEntryService;
let moderation: GroupModerationService;
/** 本群 admin / owner 名册（SOCIAL_DB 投影的替身）。 */
let admins: Map<string, string[]>;
let recorded: GroupStaffDispositionInput[];
let revoked: { readonly dispositionId: string; readonly reviewerId: string }[];
/** 复核范围读端失败（SOCIAL_DB 未绑定 = 503 的替身）。 */
let scopeFails: boolean;
let logs: string[];
let ulid = 0;

function seedUser(userId: string) {
  standing.users.set(userId, {
    createdAt: new Date(NOW_MS - 30 * DAY_MS).toISOString(),
    walletAddress: `0x${userId}`,
    username: userId,
    usernameAcquiredAt: null,
    badge: "none",
  });
  standing.settings.set(userId, {
    ...DEFAULT_SOCIAL_SETTINGS,
    userId,
    communityTermsAcceptedAt: NOW,
    communityTermsVersion: COMMUNITY_TERMS_VERSION,
  });
}

beforeEach(() => {
  ulid = 0;
  standing = createFakeSocialStanding({ nowMs: NOW_MS });
  groups = createFakeGroupHost({ nowMs: NOW_MS });
  reports = createFakeContentReports();
  appeals = createFakeModerationAppeals();
  admins = new Map();
  recorded = [];
  revoked = [];
  scopeFails = false;
  logs = [];
  entry = createGroupEntry({
    users: { isNamed: () => Promise.resolve(true) },
    host: groups.host,
    standing: standing.standing,
    newUlid: () => `01KS1G1A${String(++ulid).padStart(18, "0")}`,
    ticketSecret: () => "s".repeat(32),
    presenter: createGroupViewPresenter({
      templates: () => Promise.reject(new Error("自建群不读模板")),
      boundMarkets: () => Promise.reject(new Error("自建群不查绑定市场")),
      appeals: { findAppealsByDispositions: () => Promise.resolve([]) },
      standing: standing.standing,
    }),
  });
  moderation = createGroupModeration({
    host: groups.host,
    standing: standing.standing,
    reports: reports.reports,
    reportNotifier: createFakeReportNotifier().notifier,
    resultNotifier: createFakeReportNotifier().notifier,
    appeals: appeals.appeals,
    adminIds: (groupId) => Promise.resolve(admins.get(groupId) ?? []),
    users: { findUser: (userId) => Promise.resolve({ username: userId }) },
    dispositions: {
      reviewScopeOf: () =>
        scopeFails ? Promise.reject(new Error("SERVICE_UNAVAILABLE")) : Promise.resolve("group"),
      record: (input) => {
        recorded.push(input);
        return Promise.resolve();
      },
    },
    revoke: (disposition, reviewerId) => {
      revoked.push({ dispositionId: disposition.dispositionId, reviewerId });
      return Promise.resolve(true);
    },
    log: (event) => {
      logs.push(event);
    },
  });
});

/** 自建群：owner + 按角色加入的成员（角色直接改群 DO 成员行）；私密群只摆 owner。 */
async function groupWith(
  members: Readonly<Record<string, GroupRole>>,
  visibility: "public" | "private" = "public",
): Promise<string> {
  seedUser("owner");
  const { groupId } = unwrap(await entry.create("owner", "Alpha", NOW_MS, { visibility }));
  for (const [userId, role] of Object.entries(members)) {
    seedUser(userId);
    unwrap(await entry.join(userId, groupId, NOW_MS));
    if (role !== "member")
      groups
        .storageOf(groupId)
        .sql.exec("UPDATE group_members SET role = ? WHERE user_id = ?", role, userId);
  }
  return groupId;
}

/** 运营账号（ADR-0283 §6）：standing 现查得到 operatorId。 */
function persona(userId: string, operatorId: string) {
  seedUser(userId);
  standing.operators.set(userId, operatorId);
}

const timeout = (durationSeconds: number) =>
  ({ action: "timeout", reason: "spam", detail: null, durationSeconds }) as const;

describe("createGroupModeration：成员处置权限表（ADR-0282 §4）", () => {
  it("moderator 禁言上限 7 天，超出 = BAD_REQUEST", async () => {
    const groupId = await groupWith({ mod: "moderator", alice: "member" });
    expect(
      await moderation.moderateMember(
        "mod",
        groupId,
        "alice",
        timeout(GROUP_MODERATOR_TIMEOUT_MAX_SECONDS + 60),
        NOW_MS,
      ),
    ).toEqual({ ok: false, error: "BAD_REQUEST" });
    const result = await moderation.moderateMember(
      "mod",
      groupId,
      "alice",
      timeout(GROUP_MODERATOR_TIMEOUT_MAX_SECONDS),
      NOW_MS,
    );
    expect(result).toMatchObject({
      ok: true,
      value: { expiresAt: new Date(NOW_MS + 7 * DAY_MS).toISOString() },
    });
  });

  it.each(["admin", "owner"] as const)("%s 禁言上限 28 天", async (role) => {
    const groupId = await groupWith({
      boss: role === "admin" ? "admin" : "member",
      alice: "member",
    });
    const actor = role === "admin" ? "boss" : "owner";
    expect(
      await moderation.moderateMember(
        actor,
        groupId,
        "alice",
        timeout(GROUP_ADMIN_TIMEOUT_MAX_SECONDS + 60),
        NOW_MS,
      ),
    ).toEqual({ ok: false, error: "BAD_REQUEST" });
    expect(
      await moderation.moderateMember(
        actor,
        groupId,
        "alice",
        timeout(GROUP_ADMIN_TIMEOUT_MAX_SECONDS),
        NOW_MS,
      ),
    ).toMatchObject({ ok: true });
  });

  it("运营账号禁言 28 天：以运营身份处置（operatorId + via persona 传给群 DO）", async () => {
    const groupId = await groupWith({ alice: "member" });
    persona("ops", "op-1");
    expect(
      await moderation.moderateMember(
        "ops",
        groupId,
        "alice",
        timeout(GROUP_ADMIN_TIMEOUT_MAX_SECONDS),
        NOW_MS,
      ),
    ).toMatchObject({ ok: true });
    expect(groups.calls.find((call) => call.method === "moderateMember")?.input).toMatchObject({
      userId: "ops",
      operatorId: "op-1",
      via: "persona",
    });
  });

  it.each(["kick", "ban"] as const)("moderator 不能 %s", async (action) => {
    const groupId = await groupWith({ mod: "moderator", alice: "member" });
    expect(
      await moderation.moderateMember(
        "mod",
        groupId,
        "alice",
        { action, reason: "spam", detail: null },
        NOW_MS,
      ),
    ).toEqual({ ok: false, error: "FORBIDDEN" });
  });

  it("运营账号能封禁自建群 owner", async () => {
    const groupId = await groupWith({});
    persona("ops", "op-1");
    expect(
      await moderation.moderateMember(
        "ops",
        groupId,
        "owner",
        { action: "ban", reason: "scam", detail: null },
        NOW_MS,
      ),
    ).toMatchObject({ ok: true });
    expect((await groups.host.view(groupId, "owner"))?.banned).toBe(true);
  });

  it("非 staff 成员 ⇒ FORBIDDEN；非成员 ⇒ FORBIDDEN（群 DO 现状）", async () => {
    const groupId = await groupWith({ alice: "member", bob: "member" });
    seedUser("stranger");
    for (const actor of ["alice", "stranger"])
      expect(await moderation.moderateMember(actor, groupId, "bob", timeout(60), NOW_MS)).toEqual({
        ok: false,
        error: "FORBIDDEN",
      });
    expect(recorded).toEqual([]);
  });

  it("staff 处置落一条处置记录（本群复核、actorRole = 处置时角色）；运营账号非成员不落", async () => {
    const groupId = await groupWith({ boss: "admin", alice: "member", bob: "member" });
    persona("ops", "op-1");
    await moderation.moderateMember("boss", groupId, "alice", timeout(600), NOW_MS);
    await moderation.moderateMember("ops", groupId, "bob", timeout(600), NOW_MS);
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({
      source: "group_staff",
      reviewScope: "group",
      kind: "member_timeout",
      targetUserId: "alice",
      targetGroupId: groupId,
      actorId: "boss",
      actorRole: "admin",
      expiresAt: new Date(NOW_MS + 600_000).toISOString(),
    });
  });

  it("复核范围读失败（SOCIAL_DB 未绑定）：处置照常成功，记录退回运营复核并记日志", async () => {
    const groupId = await groupWith({ boss: "admin", alice: "member" });
    scopeFails = true;
    expect(
      await moderation.moderateMember("boss", groupId, "alice", timeout(600), NOW_MS),
    ).toMatchObject({ ok: true });
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({ reviewScope: "ops", targetUserId: "alice" });
    expect(logs).toContain("content_disposition_scope_failed");
  });

  it("解除禁言 / 解封不落处置记录", async () => {
    const groupId = await groupWith({ boss: "admin", alice: "member" });
    await moderation.moderateMember("boss", groupId, "alice", timeout(600), NOW_MS);
    recorded.length = 0;
    await moderation.moderateMember(
      "boss",
      groupId,
      "alice",
      { action: "untimeout", reason: "other", detail: null },
      NOW_MS,
    );
    expect(recorded).toEqual([]);
  });
});

/** 一条本群 staff 处置 + 对它的开放申诉。 */
function seedAppeal(groupId: string, originalActorId: string, id = "1"): ContentAppeal {
  const disposition: ContentDisposition = {
    dispositionId: `disp-${id}`,
    reportId: null,
    source: "group_staff",
    reviewScope: "group",
    kind: "member_timeout",
    targetUserId: "alice",
    targetGroupId: groupId,
    targetChannelId: null,
    targetSeq: null,
    targetMessageId: null,
    actorId: originalActorId,
    actorRole: "admin",
    reason: "spam",
    detail: null,
    expiresAt: null,
    evidenceJson: null,
    appealable: true,
    createdAt: NOW,
    revokedAt: null,
    revokedBy: null,
    falsePositive: false,
  };
  const appeal: ContentAppeal = {
    appealId: `appeal-${id}`,
    dispositionId: disposition.dispositionId,
    appellantId: "alice",
    reviewScope: "group",
    groupId,
    originalActorId,
    status: "open",
    message: "not spam",
    reviewerId: null,
    decisionReason: null,
    createdAt: NOW,
    decidedAt: null,
    slaDueAt: NOW,
    misjudged: false,
  };
  appeals.dispositionRows.set(disposition.dispositionId, disposition);
  appeals.appealRows.set(appeal.appealId, appeal);
  return appeal;
}

const accept = { decision: "accepted", reason: "ok" } as const;

describe("createGroupModeration：申诉复核（ADR-0282 §5）", () => {
  it("自建群 staff 处置由另一位 admin 复核；原处置人看不到、审不了", async () => {
    const groupId = await groupWith({ a1: "admin", a2: "admin", alice: "member" });
    admins.set(groupId, ["owner", "a1", "a2"]);
    seedAppeal(groupId, "a1");
    expect(await moderation.appeals("a1", groupId, () => ({ status: "open", limit: 50 }))).toEqual({
      ok: true,
      value: [],
    });
    expect(await moderation.resolveAppeal("a1", groupId, "appeal-1", () => accept, NOW_MS)).toEqual(
      {
        ok: false,
        error: "APPEAL_REVIEWER_CONFLICT",
      },
    );
    expect(
      await moderation.appeals("a2", groupId, () => ({ status: "open", limit: 50 })),
    ).toMatchObject({
      ok: true,
      value: [
        { appealId: "appeal-1", reconsider: false, disposition: { dispositionId: "disp-1" } },
      ],
    });
    expect(
      await moderation.resolveAppeal("a2", groupId, "appeal-1", () => accept, NOW_MS),
    ).toMatchObject({ ok: true, value: { revoked: true, appeal: { status: "accepted" } } });
    expect(revoked).toEqual([{ dispositionId: "disp-1", reviewerId: "a2" }]);
    expect(appeals.dispositionRows.get("disp-1")).toMatchObject({ falsePositive: true });
  });

  it("没有其他 admin 时按 groupAppealReviewAccess：owner 复议自己的处置（reconsider）", async () => {
    const groupId = await groupWith({ alice: "member" });
    admins.set(groupId, ["owner"]);
    seedAppeal(groupId, "owner");
    expect(
      await moderation.appeals("owner", groupId, () => ({ status: "open", limit: 50 })),
    ).toMatchObject({
      ok: true,
      value: [{ appealId: "appeal-1", reconsider: true }],
    });
    expect(
      await moderation.resolveAppeal("owner", groupId, "appeal-1", () => accept, NOW_MS),
    ).toMatchObject({ ok: true });
  });

  it("另有 admin 时 owner 不能复议自己的处置", async () => {
    const groupId = await groupWith({ a1: "admin", alice: "member" });
    admins.set(groupId, ["owner", "a1"]);
    seedAppeal(groupId, "owner");
    expect(
      await moderation.appeals("owner", groupId, () => ({ status: "open", limit: 50 })),
    ).toEqual({
      ok: true,
      value: [],
    });
    expect(
      await moderation.resolveAppeal("owner", groupId, "appeal-1", () => accept, NOW_MS),
    ).toEqual({
      ok: false,
      error: "APPEAL_REVIEWER_CONFLICT",
    });
  });

  it("运营账号在群里的处置：同一账号不能复核（APPEAL_REVIEWER_CONFLICT）", async () => {
    const groupId = await groupWith({ ops: "admin", a2: "admin", alice: "member" });
    standing.operators.set("ops", "op-1");
    admins.set(groupId, ["owner", "ops", "a2"]);
    await moderation.moderateMember("ops", groupId, "alice", timeout(600), NOW_MS);
    const [record] = recorded;
    expect(record).toMatchObject({ actorId: "ops", reviewScope: "group" });
    seedAppeal(groupId, "ops");
    expect(
      await moderation.resolveAppeal("ops", groupId, "appeal-1", () => accept, NOW_MS),
    ).toEqual({
      ok: false,
      error: "APPEAL_REVIEWER_CONFLICT",
    });
  });

  it("运营复核范围的处置：原处置人不能复核（appealReviewerAllowed 的运营分支）", async () => {
    const groupId = await groupWith({ alice: "member" });
    const appeal = seedAppeal(groupId, "op-1");
    const opsAppeal: ContentAppeal = { ...appeal, reviewScope: "ops" };
    appeals.appealRows.set(opsAppeal.appealId, opsAppeal);
    const disposition = appeals.dispositionRows.get(opsAppeal.dispositionId);
    if (disposition === undefined) throw new Error("seed");
    expect(
      await resolveAppeal(
        { appeals: appeals.appeals, revoke: () => Promise.resolve(true) },
        {
          appealId: opsAppeal.appealId,
          decision: "accepted",
          reviewerId: "op-1",
          reason: "ok",
          now: NOW,
          disposition,
        },
      ),
    ).toEqual({ error: "APPEAL_REVIEWER_CONFLICT" });
    // 本群面板看不到运营复核范围的申诉。
    expect(
      await moderation.resolveAppeal("owner", groupId, "appeal-1", () => accept, NOW_MS),
    ).toEqual({
      ok: false,
      error: "APPEAL_NOT_FOUND",
    });
  });

  it("申诉面只给 admin / owner：moderator / 公开群访客 ⇒ FORBIDDEN，私密群非成员 ⇒ GROUP_NOT_FOUND", async () => {
    const groupId = await groupWith({ mod: "moderator" });
    seedUser("stranger");
    for (const actor of ["mod", "stranger"])
      expect(
        await moderation.appeals(actor, groupId, () => ({ status: "open", limit: 50 })),
      ).toEqual({
        ok: false,
        error: "FORBIDDEN",
      });
    const privateId = await groupWith({}, "private");
    expect(
      await moderation.appeals("stranger", privateId, () => ({ status: "open", limit: 50 })),
    ).toEqual({
      ok: false,
      error: "GROUP_NOT_FOUND",
    });
  });
});

function seedReport(groupId: string, id: string, patch: Partial<ContentReport>): void {
  reports.rows.set(id, {
    reportId: id,
    reporterId: "carol",
    targetKind: "user",
    targetUserId: "alice",
    targetGroupId: groupId,
    targetChannelId: null,
    targetMessageId: null,
    reason: "spam",
    detail: null,
    evidence: null,
    status: "open",
    createdAt: new Date(NOW_MS - 40 * DAY_MS).toISOString(),
    resolvedAt: null,
    resolvedBy: null,
    ...patch,
  });
}

describe("createGroupModeration：本群举报队列", () => {
  it("已处理窗口按 GROUP_REPORT_HANDLED_WINDOW_MS（30 天）截断，入参与现行 listForGroup 调用逐字一致", async () => {
    expect(GROUP_REPORT_HANDLED_WINDOW_MS).toBe(30 * DAY_MS);
    const groupId = await groupWith({ mod: "moderator" });
    seedReport(groupId, "recent", {
      status: "resolved",
      resolvedAt: new Date(NOW_MS - 29 * DAY_MS).toISOString(),
    });
    seedReport(groupId, "stale", {
      status: "dismissed",
      resolvedAt: new Date(NOW_MS - 31 * DAY_MS).toISOString(),
    });
    seedReport(groupId, "open", {});
    const handled = await moderation.reports(
      "mod",
      groupId,
      () => ({ status: "handled", limit: 50 }),
      NOW_MS,
    );
    expect(handled.ok && handled.value.map((view) => view.reportId)).toEqual(["recent"]);
    await moderation.reports("mod", groupId, () => ({ status: "open", limit: 10 }), NOW_MS);
    const handledSince = new Date(NOW_MS - 30 * DAY_MS).toISOString();
    expect(reports.listForGroupCalls).toEqual([
      { groupId, status: "handled", limit: 50, handledSince },
      { groupId, status: "open", limit: 10, handledSince },
    ]);
  });

  it("非 staff 成员 / 公开群访客 ⇒ FORBIDDEN，私密群非成员 ⇒ GROUP_NOT_FOUND，且不查队列", async () => {
    const groupId = await groupWith({ alice: "member" });
    seedUser("stranger");
    for (const actor of ["alice", "stranger"])
      expect(
        await moderation.reports(actor, groupId, () => ({ status: "open", limit: 50 }), NOW_MS),
      ).toEqual({ ok: false, error: "FORBIDDEN" });
    const privateId = await groupWith({}, "private");
    expect(
      await moderation.reports(
        "stranger",
        privateId,
        () => ({ status: "open", limit: 50 }),
        NOW_MS,
      ),
    ).toEqual({ ok: false, error: "GROUP_NOT_FOUND" });
    expect(reports.listForGroupCalls).toEqual([]);
  });

  it("处理举报：优先类原因只记群内结论、不关单", async () => {
    const groupId = await groupWith({ mod: "moderator" });
    seedReport(groupId, "scam", { reason: "scam" });
    const result = await moderation.resolveReport("mod", groupId, "scam", () => "resolved", NOW_MS);
    expect(result).toMatchObject({ ok: true, value: { reportId: "scam", status: "open" } });
    expect(reports.rows.get("scam")).toMatchObject({ groupHandledBy: "mod", status: "open" });
    expect(
      await moderation.resolveReport("mod", groupId, "missing", () => "resolved", NOW_MS),
    ).toEqual({
      ok: false,
      error: "REPORT_NOT_FOUND",
    });
  });
});

describe("createGroupModeration：staff 面的拒绝顺序", () => {
  it("非 staff 先拿 FORBIDDEN / GROUP_NOT_FOUND，不读入参（坏入参不会先回 400）", async () => {
    const groupId = await groupWith({ alice: "member" });
    const unread = () => {
      throw new Error("staff 判定前不该读入参");
    };
    expect(await moderation.reports("alice", groupId, unread, NOW_MS)).toEqual({
      ok: false,
      error: "FORBIDDEN",
    });
    expect(await moderation.resolveReport("alice", groupId, "r", unread, NOW_MS)).toEqual({
      ok: false,
      error: "FORBIDDEN",
    });
    expect(await moderation.appeals("alice", groupId, unread)).toEqual({
      ok: false,
      error: "FORBIDDEN",
    });
    expect(await moderation.resolveAppeal("alice", groupId, "a", unread, NOW_MS)).toEqual({
      ok: false,
      error: "FORBIDDEN",
    });
  });
});

describe("createGroupModeration：举报用户 / 群", () => {
  it("能读到群的访客可以举报群里的人；举报自己 = USER_NOT_FOUND；重复举报回首条", async () => {
    const groupId = await groupWith({ alice: "member" });
    seedUser("visitor");
    const first = await moderation.reportUser(
      "visitor",
      groupId,
      "alice",
      { reason: "spam", detail: null },
      NOW_MS,
    );
    expect(first).toMatchObject({ ok: true, value: { status: "open", duplicate: false } });
    const again = await moderation.reportUser(
      "visitor",
      groupId,
      "alice",
      { reason: "spam", detail: null },
      NOW_MS,
    );
    expect(again).toMatchObject({ ok: true, value: { duplicate: true } });
    expect(
      await moderation.reportUser(
        "visitor",
        groupId,
        "visitor",
        { reason: "spam", detail: null },
        NOW_MS,
      ),
    ).toEqual({ ok: false, error: "USER_NOT_FOUND" });
  });

  it("被封禁的人不能举报群 = GROUP_NOT_FOUND", async () => {
    const groupId = await groupWith({ alice: "member" });
    await moderation.moderateMember(
      "owner",
      groupId,
      "alice",
      { action: "ban", reason: "spam", detail: null },
      NOW_MS,
    );
    expect(
      await moderation.reportGroup("alice", groupId, { reason: "scam", detail: null }, NOW_MS),
    ).toEqual({ ok: false, error: "GROUP_NOT_FOUND" });
  });
});

describe("createGroupModeration：设置与审计", () => {
  it("非成员读审核设置 = GROUP_NOT_FOUND；非 staff 读审计 = FORBIDDEN", async () => {
    const groupId = await groupWith({ alice: "member", mod: "moderator" });
    seedUser("stranger");
    expect(await moderation.settings("stranger", groupId, NOW_MS)).toEqual({
      ok: false,
      error: "GROUP_NOT_FOUND",
    });
    expect(await moderation.audit("alice", groupId, 50)).toEqual({
      ok: false,
      error: "FORBIDDEN",
    });
    await moderation.moderateMember("mod", groupId, "alice", timeout(600), NOW_MS);
    expect(await moderation.audit("mod", groupId, 50)).toMatchObject({
      ok: true,
      value: [{ action: "member_timeout" }],
    });
  });

  it("运营账号开慢速模式：以运营身份透传", async () => {
    const groupId = await groupWith({});
    persona("ops", "op-1");
    const view = await groups.host.view(groupId, "owner");
    const channelId = view?.channels[0]?.channelId ?? "";
    expect(await moderation.setSlowMode("ops", groupId, channelId, 30, NOW_MS)).toEqual({
      ok: true,
      value: 30,
    });
    expect(groups.calls.find((call) => call.method === "setSlowMode")?.input).toMatchObject({
      operatorId: "op-1",
      via: "persona",
      reason: "other",
    });
  });
});
