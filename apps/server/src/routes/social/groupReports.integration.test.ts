/**
 * 统一举报（ADR-0282 §5 / §8，SIGLA-2306）在真 workerd 里的端到端：
 * 群消息举报幂等、每人每天配额、图片证据副本、三个非新成员举报自动待审（新成员不计数）、
 * 群 staff 的本群队列与处置、优先级原因只进运营队列、举报人结果通知、我的屏蔽列表读面。
 * 只从用户 / 运营可观察面断言：HTTP 回包、历史页的折叠态、D1 队列行与 R2 证据对象。
 */
import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ops, seedOperator, setupOps, teardownOps } from "../ops/testing/opsTestKit";
import { call, resetUsers, runtime } from "../users/testing/pairingTestKit";
import { dmUser } from "./testing/dmTestKit";
import {
  connectGroup,
  createGroup,
  execGroupSql,
  flushGroupProjections,
  groupUser,
  historyPage,
  joinGroup,
  resetGroups,
  resetSocial,
  sendGroupImages,
  sendGroupText,
  social,
  uploadGroupImage,
  type DmUser,
} from "./testing/groupTestKit";

const TIMEOUT_MS = 30_000;

beforeEach(async () => {
  await resetUsers();
  await resetSocial();
  await resetGroups();
  await setupOps();
  Object.assign(runtime, { SIGLA_ENV: "local" });
});

afterEach(() => {
  vi.restoreAllMocks();
  teardownOps();
});

function reportMessage(
  user: DmUser,
  groupId: string,
  channelId: string,
  seq: number,
  reason = "spam",
) {
  return social(
    `/groups/${groupId}/channels/${channelId}/messages/${seq}/report`,
    "POST",
    { reason },
    user.token,
  );
}

async function send(owner: DmUser, groupId: string, channelId: string, body: string) {
  const { socket } = await connectGroup(owner, groupId, { watch: channelId });
  const result = await sendGroupText(socket, channelId, body);
  expect(result.ok).toBe(true);
  return {
    socket,
    seq: (result.result as { message: { seq: number } }).message.seq,
  };
}

async function reportRows(groupId: string) {
  const { results } = await env.SOCIAL_DB.prepare(
    "SELECT report_id, reporter_id, target_kind, reason, status FROM content_reports WHERE target_group_id = ? ORDER BY created_at, report_id",
  )
    .bind(groupId)
    .all<{
      report_id: string;
      reporter_id: string;
      target_kind: string;
      reason: string;
      status: string;
    }>();
  return results;
}

describe("群消息举报（真 workerd）", () => {
  it(
    "三个非新成员举报才自动待审；新成员不计；重复举报幂等；图片证据有独立副本",
    async () => {
      const owner = await groupUser();
      const [r1, r2, r3, newcomer] = await Promise.all([
        groupUser(),
        groupUser(),
        groupUser(),
        groupUser({ established: false, traded: false }),
      ]);
      const { groupId, defaultChannelId } = await createGroup(owner);
      for (const user of [r1, r2, r3, newcomer])
        expect((await joinGroup(user, groupId)).status).toBe(200);
      const { socket, seq } = await send(owner, groupId, defaultChannelId, "cheap coins here");
      // 带图消息：证据副本必须独立存在，原消息撤回后仍可复核。
      const uploaded = await uploadGroupImage(owner, groupId, defaultChannelId);
      const imageResult = await sendGroupImages(socket, defaultChannelId, [uploaded.token], "");
      expect(imageResult.ok).toBe(true);
      const imageSeq = (imageResult.result as { message: { seq: number } }).message.seq;

      const first = await reportMessage(r1, groupId, defaultChannelId, seq, "scam");
      expect(first.status).toBe(201);
      const { reportId } = await first.json<{ reportId: string }>();
      const duplicate = await reportMessage(r1, groupId, defaultChannelId, seq, "spam");
      // 契约固定成功码 201（ADR-0319）：重复举报靠 `duplicate` 区分，不再靠 200。
      expect(duplicate.status).toBe(201);
      await expect(duplicate.json()).resolves.toMatchObject({ reportId, duplicate: true });

      // 两条非新成员 + 一个新成员：新成员不计数，仍 visible。
      expect((await reportMessage(r2, groupId, defaultChannelId, seq)).status).toBe(201);
      expect((await reportMessage(newcomer, groupId, defaultChannelId, seq)).status).toBe(201);
      let page = await historyPage(r1, groupId, defaultChannelId);
      expect(page.messages.find((message) => message.seq === seq)?.moderation).toBe("visible");

      // 第三个非新成员：自动待审，其他人看到折叠。
      expect((await reportMessage(r3, groupId, defaultChannelId, seq)).status).toBe(201);
      page = await historyPage(r1, groupId, defaultChannelId);
      const held = page.messages.find((message) => message.seq === seq);
      expect(held?.moderation).toBe("held");
      expect(held?.body).toBeNull();
      // 作者本人仍看得到原文与「待审核」标记。
      const authorPage = await historyPage(owner, groupId, defaultChannelId);
      expect(authorPage.messages.find((message) => message.seq === seq)?.body).toBe(
        "cheap coins here",
      );

      // 带图消息的证据副本：R2 里按 reportId 独立存，不依赖原对象。
      const imageReport = await reportMessage(r1, groupId, defaultChannelId, imageSeq, "scam");
      expect(imageReport.status).toBe(201);
      const { reportId: imageReportId } = await imageReport.json<{ reportId: string }>();
      const copies = await env.SOCIAL_GROUP_BUCKET.list({
        prefix: `group-evidence/${imageReportId}/`,
      });
      expect(copies.objects.map((object) => object.key)).toEqual([
        `group-evidence/${imageReportId}/0`,
      ]);

      // 同一条消息同一举报人只留一条；不同举报人各一条。
      await flushGroupProjections(groupId);
      const rows = (await reportRows(groupId)).filter((row) => row.target_kind === "group_message");
      expect(rows.filter((row) => row.reporter_id === r1.userId)).toHaveLength(2);
      expect(rows).toHaveLength(5);
    },
    TIMEOUT_MS,
  );

  it(
    "群 staff 列出并处置本群举报；优先级原因只进运营队列；举报人收到结果通知",
    async () => {
      const owner = await groupUser();
      const admin = await groupUser();
      const reporter = await groupUser();
      const target = await groupUser();
      const { groupId, defaultChannelId } = await createGroup(owner);
      for (const user of [admin, reporter, target])
        expect((await joinGroup(user, groupId)).status).toBe(200);
      await execGroupSql(
        groupId,
        "UPDATE group_members SET role = 'admin' WHERE user_id = ?",
        admin.userId,
      );
      const { seq } = await send(target, groupId, defaultChannelId, "buy my coin");
      const spam = await reportMessage(reporter, groupId, defaultChannelId, seq, "spam");
      expect(spam.status).toBe(201);
      const scam = await reportMessage(admin, groupId, defaultChannelId, seq, "scam");
      expect(scam.status).toBe(201);
      const userReport = await social(
        `/groups/${groupId}/users/${target.userId}/report`,
        "POST",
        { reason: "harassment" },
        reporter.token,
      );
      expect(userReport.status).toBe(201);
      const report = await social(
        `/groups/${groupId}/report`,
        "POST",
        { reason: "other" },
        reporter.token,
      );
      expect(report.status).toBe(201);
      await flushGroupProjections(groupId);

      // 非 staff 读不到本群队列。
      const denied = await social(`/groups/${groupId}/reports`, "GET", undefined, reporter.token);
      expect(denied.status).toBe(403);

      // staff 看到群消息 + 用户举报；群举报只到运营，不在本群队列。
      const list = await social(`/groups/${groupId}/reports`, "GET", undefined, owner.token);
      expect(list.status).toBe(200);
      const { reports } = await list.json<{
        reports: { reportId: string; targetKind: string; reason: string; opsOnly: boolean }[];
      }>();
      expect(reports.map((item) => item.targetKind).sort()).toEqual([
        "group_message",
        "group_message",
        "user",
      ]);
      expect(reports.filter((item) => item.opsOnly).map((item) => item.reason)).toEqual(["scam"]);

      const spamReport = reports.find((item) => item.reason === "spam");
      const scamReport = reports.find((item) => item.reason === "scam");
      if (spamReport === undefined || scamReport === undefined) throw new Error("missing reports");
      expect(spamReport.opsOnly).toBe(false);
      expect(scamReport.opsOnly).toBe(true);

      // staff 视角匿名（SIGLA-2329）：没有举报人身份，同一条消息的两份举报按时刻编号 Reporter 1 / 2。
      expect(reports.every((item) => !("reporterId" in item))).toBe(true);
      expect(
        reports
          .filter((item) => item.targetKind === "group_message")
          .map((item) => (item as unknown as { reporterNumber: number }).reporterNumber)
          .sort(),
      ).toEqual([1, 2]);

      // 优先级原因（SIGLA-2329）：staff 处理进 Handled、标 Sigla still reviewing，但仍 open 留在运营队列；
      // 举报人此时不收结果通知（运营结案才发）。
      const handled = await social(
        `/groups/${groupId}/reports/${scamReport.reportId}`,
        "POST",
        { status: "resolved" },
        owner.token,
      );
      expect(handled.status).toBe(200);
      await expect(handled.json()).resolves.toMatchObject({
        report: {
          status: "open",
          siglaReviewing: true,
          handled: { status: "resolved", byUserId: owner.userId, bySigla: false },
        },
      });
      const scamNotice = await env.SOCIAL_DB.prepare(
        "SELECT COUNT(*) AS n FROM social_notifications WHERE user_id = ? AND kind = 'report_result'",
      )
        .bind(admin.userId)
        .first<{ n: number }>();
      expect(scamNotice?.n).toBe(0);

      // 普通原因：staff 关单，举报人收到结果通知。
      const resolved = await social(
        `/groups/${groupId}/reports/${spamReport.reportId}`,
        "POST",
        { status: "resolved" },
        admin.token,
      );
      expect(resolved.status).toBe(200);
      const notification = await env.SOCIAL_DB.prepare(
        "SELECT kind FROM social_notifications WHERE user_id = ? AND kind = 'report_result'",
      )
        .bind(reporter.userId)
        .first<{ kind: string }>();
      expect(notification?.kind).toBe("report_result");

      // 运营队列：私信 / 群消息 / 用户 / 群都在，诈骗类置顶。
      const queue = await ops("/reports", await seedOperator("reviewer"));
      expect(queue.status).toBe(200);
      const { reports: opsReports } = await queue.json<{
        reports: { targetKind: string; reason: string }[];
      }>();
      expect(opsReports.map((item) => item.targetKind)).toEqual(
        expect.arrayContaining(["group_message", "user", "group"]),
      );
      expect(opsReports[0]?.reason).toBe("scam");

      // Open / Handled 分区：处理过的两条进 Handled（含仍待运营复核的诈骗类），Open 只剩用户举报。
      const open = await social(
        `/groups/${groupId}/reports?status=open`,
        "GET",
        undefined,
        owner.token,
      );
      const openReports = (await open.json<{ reports: { targetKind: string }[] }>()).reports;
      expect(openReports.map((item) => item.targetKind)).toEqual(["user"]);
      const handledList = await social(
        `/groups/${groupId}/reports?status=handled`,
        "GET",
        undefined,
        owner.token,
      );
      const handledReports = (
        await handledList.json<{
          reports: {
            reason: string;
            siglaReviewing: boolean;
            handled: { byUserId: string | null; bySigla: boolean } | null;
          }[];
        }>()
      ).reports;
      expect(
        handledReports
          .map((item) => [item.reason, item.siglaReviewing, item.handled?.byUserId])
          .sort(),
      ).toEqual([
        ["scam", true, owner.userId],
        ["spam", false, admin.userId],
      ]);
    },
    TIMEOUT_MS,
  );

  it(
    "已登录未加入的访客能举报公开群里的消息与用户（SIGLA-2329）；访客举报不计入自动待审；私密群非成员不能",
    async () => {
      const owner = await groupUser();
      const visitor = await groupUser();
      const { groupId, defaultChannelId } = await createGroup(owner);
      const { seq } = await send(owner, groupId, defaultChannelId, "visible to visitors");
      const report = await reportMessage(visitor, groupId, defaultChannelId, seq, "impersonation");
      expect(report.status).toBe(201);
      const userReport = await social(
        `/groups/${groupId}/users/${owner.userId}/report`,
        "POST",
        { reason: "impersonation" },
        visitor.token,
      );
      expect(userReport.status).toBe(201);
      await flushGroupProjections(groupId);
      const rows = await reportRows(groupId);
      expect(rows.map((row) => [row.reporter_id, row.target_kind, row.reason]).sort()).toEqual([
        [visitor.userId, "group_message", "impersonation"],
        [visitor.userId, "user", "impersonation"],
      ]);
      // 访客没有信任档快照：按新成员算，不计入自动待审人数。
      const counted = await runInDurableObject(
        env.SOCIAL_GROUP.getByName(groupId),
        (_instance, state) =>
          state.storage.sql
            .exec(
              "SELECT trust_tier FROM group_message_reports WHERE reporter_id = ?",
              visitor.userId,
            )
            .toArray(),
      );
      expect(counted).toEqual([{ trust_tier: "new" }]);

      const { groupId: privateId, defaultChannelId: privateChannel } = await createGroup(
        owner,
        "Private",
        { visibility: "private" },
      );
      const { seq: privateSeq } = await send(owner, privateId, privateChannel, "members only");
      expect((await reportMessage(visitor, privateId, privateChannel, privateSeq)).status).toBe(
        403,
      );
    },
    TIMEOUT_MS,
  );

  it(
    "我的屏蔽列表读面：屏蔽后出现在 /me/blocks",
    async () => {
      const a = await dmUser();
      const b = await dmUser();
      const blocked = await call(`/me/blocks/${b.userId}`, "PUT", undefined, a.token);
      expect(blocked.status).toBe(200);
      const list = await social("/me/blocks", "GET", undefined, a.token);
      expect(list.status).toBe(200);
      await expect(list.json()).resolves.toEqual({ userIds: [b.userId] });
    },
    TIMEOUT_MS,
  );
});
