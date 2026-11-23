/// <reference types="@cloudflare/vitest-pool-workers/types" />
// 运营举报队列与申诉（SIGLA-2311，ADR-0282 §5 / ADR-0283 §5 §7）：认领防重复、打开详情写访问日志、
// 申诉换人复核、成立撤销原处置并打误判标。只从 HTTP 与 D1 可观察面断言。
import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createGroup,
  flushGroupProjections,
  groupUser,
  joinGroup,
  resetGroups,
  resetSocial,
  social,
} from "../social/testing/groupTestKit";
import { resetUsers } from "../users/testing/pairingTestKit";
import { ops, seedOperator, setupOps, teardownOps } from "./testing/opsTestKit";

const TIMEOUT_MS = 30_000;

beforeEach(async () => {
  await resetUsers();
  await resetSocial();
  await resetGroups();
  await setupOps();
});

afterEach(() => {
  vi.restoreAllMocks();
  teardownOps();
});

async function reportedUserInGroup() {
  const owner = await groupUser();
  const target = await groupUser();
  const reporter = await groupUser();
  const { groupId } = await createGroup(owner);
  for (const user of [target, reporter]) expect((await joinGroup(user, groupId)).status).toBe(200);
  const response = await social(
    `/groups/${groupId}/users/${target.userId}/report`,
    "POST",
    { reason: "spam" },
    reporter.token,
  );
  expect(response.status).toBe(201);
  const { reportId } = await response.json<{ reportId: string }>();
  return { owner, target, reporter, groupId, reportId };
}

async function groupMemberTimeout(groupId: string, userId: string) {
  return runInDurableObject(env.SOCIAL_GROUP.getByName(groupId), (_instance, state) => {
    const rows = state.storage.sql
      .exec<{ timed_out_until: string | null }>(
        "SELECT timed_out_until FROM group_members WHERE user_id = ?",
        userId,
      )
      .toArray();
    return rows[0]?.timed_out_until ?? null;
  });
}

describe("运营举报队列与申诉（真 workerd）", () => {
  it(
    "认领防重复；打开详情写访问日志；申诉不能由原处置人复核；成立后撤销禁言并打误判标",
    async () => {
      const { target, groupId, reportId } = await reportedUserInGroup();
      const reviewerA = await seedOperator("reviewer");
      const reviewerB = await seedOperator("reviewer");

      // 认领：A 先认领，B 再认领冲突；A 重复认领幂等。
      expect((await ops(`/reports/${reportId}/claim`, reviewerA, { method: "POST" })).status).toBe(
        200,
      );
      const conflict = await ops(`/reports/${reportId}/claim`, reviewerB, { method: "POST" });
      expect(conflict.status).toBe(409);
      expect(await conflict.json()).toEqual({ error: "REPORT_CLAIMED" });
      expect((await ops(`/reports/${reportId}/claim`, reviewerA, { method: "POST" })).status).toBe(
        200,
      );

      // 打开详情：有上下文 + 同目标统计，并写一条访问日志。
      const detail = await ops(`/reports/${reportId}`, reviewerA);
      expect(detail.status).toBe(200);
      const detailBody = await detail.json<{
        report: { claimedBy: string };
        stats: { reporterCount: number };
      }>();
      expect(detailBody.report.claimedBy).toBe(reviewerA.operatorId);
      expect(detailBody.stats.reporterCount).toBe(1);
      const access = await env.USER_DB.prepare(
        "SELECT operator_id, resource_kind, resource_id FROM ops_access_log WHERE resource_id=?",
      )
        .bind(reportId)
        .all<{ operator_id: string; resource_kind: string; resource_id: string }>();
      expect(access.results).toHaveLength(1);
      expect(access.results[0]).toMatchObject({
        operator_id: reviewerA.operatorId,
        resource_kind: "report",
        resource_id: reportId,
      });

      // 处置：禁言 1 小时；disposition 作为申诉凭据落库。
      const acted = await ops(`/reports/${reportId}/actions`, reviewerA, {
        method: "POST",
        body: {
          action: "member_timeout",
          durationSeconds: 3600,
          reason: "spam",
          note: "spam burst",
        },
      });
      expect(acted.status).toBe(200);
      const { disposition } = await acted.json<{
        disposition: { dispositionId: string; actorId: string; falsePositive: boolean };
      }>();
      expect(disposition.actorId).toBe(reviewerA.operatorId);
      expect(await groupMemberTimeout(groupId, target.userId)).not.toBeNull();

      // 用户从处置通知提交申诉（通知 ID = disposition ID）。
      const submitted = await social(
        "/appeals",
        "POST",
        {
          groupId,
          noticeId: disposition.dispositionId,
          message: "I did not spam; please check the context.",
        },
        target.token,
      );
      expect(submitted.status).toBe(201);
      const { appeal } = await submitted.json<{ appeal: { appealId: string } }>();

      // 原处置人不能复核。
      const same = await ops(`/appeals/${appeal.appealId}/decision`, reviewerA, {
        method: "POST",
        body: { decision: "accepted", reason: "overturn" },
      });
      expect(same.status).toBe(409);
      expect(await same.json()).toEqual({ error: "APPEAL_REVIEWER_CONFLICT" });

      // 换人复核：成立 → 撤销禁言 + 误判标 + 通知申诉人。
      const decided = await ops(`/appeals/${appeal.appealId}/decision`, reviewerB, {
        method: "POST",
        body: { decision: "accepted", reason: "context shows no spam" },
      });
      expect(decided.status).toBe(200);
      expect(await decided.json()).toMatchObject({ revoked: true });
      expect(await groupMemberTimeout(groupId, target.userId)).toBeNull();
      const stored = await env.SOCIAL_DB.prepare(
        "SELECT revoked_at, revoked_by, false_positive FROM content_dispositions WHERE disposition_id=?",
      )
        .bind(disposition.dispositionId)
        .first<{ revoked_at: string | null; revoked_by: string | null; false_positive: number }>();
      expect(stored?.revoked_at).not.toBeNull();
      expect(stored?.revoked_by).toBe(reviewerB.operatorId);
      expect(stored?.false_positive).toBe(1);

      // 用户侧能看到结果。
      const mine = await social("/appeals", "GET", undefined, target.token);
      expect(mine.status).toBe(200);
      expect(
        (await mine.json<{ appeals: Array<{ appealId: string; status: string }> }>()).appeals,
      ).toContainEqual(expect.objectContaining({ appealId: appeal.appealId, status: "accepted" }));
    },
    TIMEOUT_MS,
  );

  it(
    "自建群 staff 的处置进本群 admin 队列；原处置人不能复核；成立后解封",
    async () => {
      const owner = await groupUser();
      const staff = await groupUser();
      const target = await groupUser();
      const { groupId } = await createGroup(owner);
      for (const user of [staff, target]) expect((await joinGroup(user, groupId)).status).toBe(200);
      await flushGroupProjections(groupId);
      expect(
        (
          await social(
            `/groups/${groupId}/members/${staff.userId}/role`,
            "POST",
            { role: "admin" },
            owner.token,
          )
        ).status,
      ).toBe(200);
      const banned = await social(
        `/groups/${groupId}/moderation/members/${target.userId}`,
        "POST",
        { action: "ban", reason: "spam" },
        staff.token,
      );
      expect(banned.status).toBe(200);
      const { notice } = await banned.json<{ notice: { noticeId: string } }>();
      const submitted = await social(
        "/appeals",
        "POST",
        { groupId, noticeId: notice.noticeId, message: "Please review this ban." },
        target.token,
      );
      expect(submitted.status).toBe(201);
      const { appeal } = await submitted.json<{ appeal: { appealId: string } }>();
      const queue = await social(`/groups/${groupId}/appeals`, "GET", undefined, owner.token);
      expect(queue.status).toBe(200);
      await flushGroupProjections(groupId);
      const same = await social(
        `/groups/${groupId}/appeals/${appeal.appealId}`,
        "POST",
        { decision: "accepted", reason: "overturn" },
        staff.token,
      );
      expect(same.status).toBe(409);
      const decided = await social(
        `/groups/${groupId}/appeals/${appeal.appealId}`,
        "POST",
        { decision: "accepted", reason: "no evidence" },
        owner.token,
      );
      expect(decided.status).toBe(200);
      expect(await decided.json()).toMatchObject({ revoked: true });
      const bans = await env.SOCIAL_GROUP.getByName(groupId);
      const stillBanned = await runInDurableObject(bans, (_instance, state) => {
        return state.storage.sql
          .exec<{ n: number }>(
            "SELECT COUNT(*) AS n FROM group_bans WHERE user_id = ?",
            target.userId,
          )
          .one();
      });
      expect(stillBanned.n).toBe(0);
    },
    TIMEOUT_MS,
  );
});
