/// <reference types="@cloudflare/vitest-pool-workers/types" />
/**
 * 申诉补齐（SIGLA-2329）：处置通知带申诉期限与状态；申诉 / 举报结果走 Sigla 系统通知通道（`/notifications`）；
 * 自建群复核分配——处置人看不到自己处置的申诉，owner 的处置且没有其他 admin 时 owner 复议（reconsider）。
 */
import { beforeEach, describe, expect, it } from "vitest";

import type {
  GroupAppealReviewListResponse,
  GroupView,
  SocialSystemNotificationPage,
} from "@sigla/social/server";

import { clock, resetUsers } from "../users/testing/pairingTestKit";
import {
  createGroup,
  execGroupSql,
  flushGroupProjections,
  groupUser,
  groupView,
  joinGroup,
  resetGroups,
  resetSocial,
  social,
  type DmUser,
} from "./testing/groupTestKit";

const TIMEOUT_MS = 30_000;
const DAY_MS = 86_400_000;

beforeEach(async () => {
  await resetUsers();
  await resetSocial();
  await resetGroups();
});

function moderate(staff: DmUser, groupId: string, targetId: string, body: unknown) {
  return social(`/groups/${groupId}/moderation/members/${targetId}`, "POST", body, staff.token);
}

async function appealQueue(user: DmUser, groupId: string) {
  const response = await social(`/groups/${groupId}/appeals`, "GET", undefined, user.token);
  expect(response.status).toBe(200);
  return (await response.json<GroupAppealReviewListResponse>()).appeals;
}

async function notifications(user: DmUser) {
  const response = await social("/notifications", "GET", undefined, user.token);
  expect(response.status).toBe(200);
  return response.json<SocialSystemNotificationPage>();
}

async function setRole(
  owner: DmUser,
  groupId: string,
  userId: string,
  role: "admin" | "moderator",
) {
  expect(
    (await social(`/groups/${groupId}/members/${userId}/role`, "POST", { role }, owner.token))
      .status,
  ).toBe(200);
}

describe("处置通知带申诉期限与状态", () => {
  it(
    "available → open → rejected；截止 = 处置时刻 + 7 天；过期未申诉 = expired；结果进系统通知并可标已读",
    async () => {
      const owner = await groupUser();
      const mod = await groupUser();
      const target = await groupUser();
      const late = await groupUser();
      const { groupId } = await createGroup(owner);
      for (const user of [mod, target, late])
        expect((await joinGroup(user, groupId)).status).toBe(200);
      await flushGroupProjections(groupId);
      await setRole(owner, groupId, mod.userId, "moderator");
      expect(
        (
          await moderate(mod, groupId, target.userId, {
            action: "timeout",
            reason: "spam",
            durationSeconds: 3600,
          })
        ).status,
      ).toBe(200);
      const [notice] = (await groupView(target, groupId)).notices ?? [];
      if (notice === undefined) throw new Error("notice missing");
      expect(notice.appealStatus).toBe("available");
      expect(notice.appealDeadline).toBe(
        new Date(Date.parse(notice.createdAt) + 7 * DAY_MS).toISOString(),
      );

      const submitted = await social(
        "/appeals",
        "POST",
        { groupId, noticeId: notice.noticeId, message: "I was not spamming." },
        target.token,
      );
      expect(submitted.status).toBe(201);
      const { appeal } = await submitted.json<{ appeal: { appealId: string } }>();
      expect((await groupView(target, groupId)).notices?.[0]?.appealStatus).toBe("open");

      const decided = await social(
        `/groups/${groupId}/appeals/${appeal.appealId}`,
        "POST",
        { decision: "rejected", reason: "Spam confirmed" },
        owner.token,
      );
      expect(decided.status).toBe(200);
      expect((await groupView(target, groupId)).notices?.[0]?.appealStatus).toBe("rejected");

      const inbox = await notifications(target);
      expect(inbox.unreadCount).toBe(1);
      expect(inbox.notifications).toEqual([
        expect.objectContaining({
          kind: "appeal_result",
          groupId,
          subjectId: appeal.appealId,
          outcome: "rejected",
          readAt: null,
        }),
      ]);
      const read = await social("/notifications/read", "POST", {}, target.token);
      expect(read.status).toBe(200);
      expect((await notifications(target)).unreadCount).toBe(0);

      // 另一条处置 8 天后没申诉：expired。
      expect(
        (
          await moderate(owner, groupId, late.userId, {
            action: "timeout",
            reason: "harassment",
            durationSeconds: 60,
          })
        ).status,
      ).toBe(200);
      // 把这条通知的处置时刻拨回 8 天前（会话不随之过期）。
      await execGroupSql(
        groupId,
        "UPDATE group_member_notices SET created_at = ? WHERE user_id = ?",
        new Date(clock.now() - 8 * DAY_MS).toISOString(),
        late.userId,
      );
      const view: GroupView = await groupView(late, groupId);
      expect(view.notices?.[0]?.appealStatus).toBe("expired");
    },
    TIMEOUT_MS,
  );
});

describe("复核分配", () => {
  it(
    "owner 的处置且没有其他 admin：owner 复议（reconsider）并能结案；有其他 admin 后 owner 看不到、也审不了",
    async () => {
      const owner = await groupUser();
      const target = await groupUser();
      const second = await groupUser();
      const admin = await groupUser();
      const { groupId } = await createGroup(owner);
      for (const user of [target, second, admin])
        expect((await joinGroup(user, groupId)).status).toBe(200);
      await flushGroupProjections(groupId);

      const appealFor = async (user: DmUser) => {
        const muted = await moderate(owner, groupId, user.userId, {
          action: "timeout",
          reason: "spam",
          durationSeconds: 600,
        });
        const { notice } = await muted.json<{ notice: { noticeId: string } }>();
        const submitted = await social(
          "/appeals",
          "POST",
          { groupId, noticeId: notice.noticeId, message: "Please reconsider." },
          user.token,
        );
        expect(submitted.status).toBe(201);
        return (await submitted.json<{ appeal: { appealId: string } }>()).appeal.appealId;
      };

      const first = await appealFor(target);
      expect(await appealQueue(owner, groupId)).toEqual([
        expect.objectContaining({ appealId: first, reconsider: true }),
      ]);
      const reconsidered = await social(
        `/groups/${groupId}/appeals/${first}`,
        "POST",
        { decision: "accepted", reason: "My mistake" },
        owner.token,
      );
      expect(reconsidered.status).toBe(200);
      expect(await reconsidered.json()).toMatchObject({ revoked: true });

      // 有了其他 admin：owner 自己的处置交给那位 admin。
      await setRole(owner, groupId, admin.userId, "admin");
      await flushGroupProjections(groupId);
      const secondAppeal = await appealFor(second);
      expect(await appealQueue(owner, groupId)).toEqual([]);
      expect(await appealQueue(admin, groupId)).toEqual([
        expect.objectContaining({ appealId: secondAppeal, reconsider: false }),
      ]);
      expect(
        (
          await social(
            `/groups/${groupId}/appeals/${secondAppeal}`,
            "POST",
            { decision: "rejected", reason: "self" },
            owner.token,
          )
        ).status,
      ).toBe(409);
      expect(
        (
          await social(
            `/groups/${groupId}/appeals/${secondAppeal}`,
            "POST",
            { decision: "rejected", reason: "Confirmed" },
            admin.token,
          )
        ).status,
      ).toBe(200);
    },
    TIMEOUT_MS,
  );
});

describe("举报结果走系统通知", () => {
  it(
    "staff 结案后举报人收到 report_result（actioned / no_violation，不透露具体处置）",
    async () => {
      const owner = await groupUser();
      const reporter = await groupUser();
      const target = await groupUser();
      const { groupId } = await createGroup(owner);
      for (const user of [reporter, target])
        expect((await joinGroup(user, groupId)).status).toBe(200);
      const reported = await social(
        `/groups/${groupId}/users/${target.userId}/report`,
        "POST",
        { reason: "harassment", detail: "Keeps insulting people" },
        reporter.token,
      );
      expect(reported.status).toBe(201);
      const { reportId } = await reported.json<{ reportId: string }>();
      expect(
        (
          await social(
            `/groups/${groupId}/reports/${reportId}`,
            "POST",
            { status: "dismissed" },
            owner.token,
          )
        ).status,
      ).toBe(200);
      const inbox = await notifications(reporter);
      expect(inbox.notifications).toEqual([
        expect.objectContaining({
          kind: "report_result",
          subjectId: reportId,
          outcome: "no_violation",
          groupId,
        }),
      ]);
      expect(
        (await social("/notifications?cursor=bad", "GET", undefined, reporter.token)).status,
      ).toBe(400);
    },
    TIMEOUT_MS,
  );
});
