/// <reference types="@cloudflare/vitest-pool-workers/types" />
// 运营台举报处置与申诉恢复（SIGLA-2344，ADR-0283 §5 §7 / ADR-0282 §5）：私信消息删除 / 标待审、处置即认领并关单、
// 别人认领中拒绝、证据图片经 Worker 读私有 R2 并写访问日志、申诉队列隐藏条数、删消息申诉成立后恢复（私信与群）、
// 禁言四档与审核员带期限社交撤权。只从 HTTP / WS / D1 可观察面断言。
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ChannelMessageView } from "@sigla/social/server";

import {
  clientUlid,
  connectConversation,
  dmUser,
  follow,
  isChannelDelta,
  openDm,
  readDmImage,
  resetSocial,
  sendText,
  social,
  uploadDmImage,
  type ChannelSyncFrameShape,
  type DmUser,
} from "../social/testing/dmTestKit";
import {
  connectGroup,
  createGroup,
  flushGroupProjections,
  groupUser,
  groupView,
  history,
  joinGroup,
  resetGroups,
  sendGroupText,
} from "../social/testing/groupTestKit";
import { resetUsers, runtime } from "../users/testing/pairingTestKit";
import { ops, seedOperator, setupOps, teardownOps } from "./testing/opsTestKit";

const TIMEOUT_MS = 40_000;

beforeEach(async () => {
  await resetUsers();
  await resetSocial();
  await resetGroups();
  await setupOps();
  Object.assign(runtime, { SIGLA_ENV: "local", CSAM_SCANNER_URL: undefined });
});

afterEach(() => {
  vi.restoreAllMocks();
  teardownOps();
});

async function mutualPair(): Promise<[DmUser, DmUser]> {
  const a = await dmUser();
  const b = await dmUser();
  await follow(a, b);
  await follow(b, a);
  return [a, b];
}

async function reportDm(reporter: DmUser, conversationId: string, messageId: string) {
  const response = await social(
    `/dm/${conversationId}/messages/${messageId}/report`,
    "POST",
    { reason: "scam", detail: "fake airdrop" },
    reporter.token,
  );
  expect(response.status).toBe(201);
  return (await response.json<{ reportId: string }>()).reportId;
}

async function reportStatus(reportId: string) {
  return env.SOCIAL_DB.prepare(
    "SELECT status, claimed_by, resolved_by FROM content_reports WHERE report_id=?",
  )
    .bind(reportId)
    .first<{ status: string; claimed_by: string | null; resolved_by: string | null }>();
}

async function accessRows(reportId: string): Promise<number> {
  const row = await env.USER_DB.prepare(
    "SELECT COUNT(*) AS n FROM ops_access_log WHERE resource_id=?",
  )
    .bind(reportId)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

describe("私信消息举报处置（真 workerd）", () => {
  it(
    "删除即认领并关单；双方只见墓碑、图片读不到；证据图经 Worker 读并记访问日志；申诉成立后恢复",
    async () => {
      const [a, b] = await mutualPair();
      const { conversationId } = await openDm(a, b);
      const convA = await connectConversation(a, conversationId);
      const convB = await connectConversation(b, conversationId);
      const uploaded = await uploadDmImage(a, conversationId);
      const sent = await convA.socket.rpc("send", {
        messageId: clientUlid(),
        body: "send 0.1 ETH to claim",
        attachments: [{ token: uploaded.token }],
      });
      expect(sent.ok).toBe(true);
      const message = (sent.result as { message: ChannelMessageView }).message;
      const reportId = await reportDm(b, conversationId, message.id);

      const reviewerA = await seedOperator("reviewer");
      const reviewerB = await seedOperator("reviewer");

      // 证据图：经 Worker 从私有 R2 读，读一次记一条访问日志。
      const before = await accessRows(reportId);
      const evidence = await ops(`/reports/${reportId}/evidence/0`, reviewerA);
      expect(evidence.status).toBe(200);
      expect(evidence.headers.get("Content-Type")).toBe("image/png");
      expect(new Uint8Array(await evidence.arrayBuffer()).length).toBeGreaterThan(0);
      expect(await accessRows(reportId)).toBe(before + 1);
      expect((await ops(`/reports/${reportId}/evidence/3`, reviewerA)).status).toBe(404);

      // 备注必填。
      const noNote = await ops(`/reports/${reportId}/actions`, reviewerA, {
        method: "POST",
        body: { action: "message_remove", reason: "scam" },
      });
      expect(noNote.status).toBe(400);

      // 没认领直接处置 → 当场认领、关单。
      const removed = await ops(`/reports/${reportId}/actions`, reviewerA, {
        method: "POST",
        body: { action: "message_remove", reason: "scam", note: "phishing link" },
      });
      expect(removed.status).toBe(200);
      const { disposition, report } = await removed.json<{
        disposition: { dispositionId: string; kind: string; targetUserId: string };
        report: { status: string };
      }>();
      expect(disposition).toMatchObject({ kind: "message_remove", targetUserId: a.userId });
      expect(report.status).toBe("resolved");
      expect(await reportStatus(reportId)).toMatchObject({
        status: "resolved",
        claimed_by: reviewerA.operatorId,
        resolved_by: reviewerA.operatorId,
      });

      // 在线双方都收到折叠后的墓碑（正文 / 附件清空，带 moderation）。
      for (const conv of [convA, convB]) {
        const frame = await conv.socket.next<{ messages: ChannelMessageView[] } & { type: string }>(
          (candidate) =>
            isChannelDelta(candidate) &&
            (candidate as unknown as { messages: ChannelMessageView[] }).messages.some(
              (item) => item.id === message.id && item.moderation === "removed",
            ),
        );
        const view = frame.messages.find((item) => item.id === message.id);
        expect(view).toMatchObject({ body: null, attachments: [], moderation: "removed" });
      }
      expect((await readDmImage(b, conversationId, message.id)).status).toBe(404);
      expect((await readDmImage(a, conversationId, message.id)).status).toBe(404);

      // 已结单：再处置 → 409 REPORT_CLOSED。
      const again = await ops(`/reports/${reportId}/actions`, reviewerB, {
        method: "POST",
        body: { action: "message_release", reason: "other", note: "late" },
      });
      expect(again.status).toBe(409);
      expect(await again.json()).toEqual({ error: "REPORT_CLOSED" });

      // 作者按处置 ID 申诉；原处置人的队列隐藏它并给出条数，直链复核 409。
      const appealed = await social(
        "/appeals",
        "POST",
        { dispositionId: disposition.dispositionId, message: "It was a real partner airdrop." },
        a.token,
      );
      expect(appealed.status).toBe(201);
      const { appeal } = await appealed.json<{ appeal: { appealId: string } }>();
      expect(
        (
          await social(
            "/appeals",
            "POST",
            { dispositionId: disposition.dispositionId, message: "not me" },
            b.token,
          )
        ).status,
      ).toBe(403);

      const queueA = await (
        await ops("/appeals", reviewerA)
      ).json<{
        appeals: { appealId: string }[];
        hiddenCount: number;
      }>();
      expect(queueA.hiddenCount).toBe(1);
      expect(queueA.appeals.map((item) => item.appealId)).not.toContain(appeal.appealId);
      const queueB = await (
        await ops("/appeals", reviewerB)
      ).json<{
        appeals: { appealId: string }[];
        hiddenCount: number;
        names: { operators: Record<string, string> };
      }>();
      expect(queueB.hiddenCount).toBe(0);
      expect(queueB.appeals.map((item) => item.appealId)).toContain(appeal.appealId);
      expect(queueB.names.operators[reviewerA.operatorId]).toBe("reviewer");
      const conflict = await ops(`/appeals/${appeal.appealId}/decision`, reviewerA, {
        method: "POST",
        body: { decision: "accepted", reason: "self" },
      });
      expect(conflict.status).toBe(409);
      expect(await conflict.json()).toEqual({ error: "APPEAL_REVIEWER_CONFLICT" });

      // 换人复核成立 → 消息恢复：重新握手看到原文与图片。
      const decided = await ops(`/appeals/${appeal.appealId}/decision`, reviewerB, {
        method: "POST",
        body: { decision: "accepted", reason: "partner domain verified" },
      });
      expect(decided.status).toBe(200);
      expect(await decided.json()).toMatchObject({ revoked: true });
      const fresh = await connectConversation(b, conversationId);
      const restored = (fresh.sync as ChannelSyncFrameShape).messages.find(
        (item) => item.id === message.id,
      );
      expect(restored).toMatchObject({ body: "send 0.1 ETH to claim" });
      expect(restored?.moderation).toBeUndefined();
      expect(restored?.attachments).toHaveLength(1);
      expect((await readDmImage(b, conversationId, message.id)).status).toBe(200);
    },
    TIMEOUT_MS,
  );

  it(
    "标待审：作者照见原文，对方只见折叠；别人认领中处置 → 409 REPORT_CLAIMED",
    async () => {
      const [a, b] = await mutualPair();
      const { conversationId } = await openDm(a, b);
      const convA = await connectConversation(a, conversationId);
      const result = await sendText(convA.socket, "dm me for presale");
      const message = (result.result as { message: ChannelMessageView }).message;
      const reportId = await reportDm(b, conversationId, message.id);
      const reviewerA = await seedOperator("reviewer");
      const reviewerB = await seedOperator("reviewer");

      expect((await ops(`/reports/${reportId}/claim`, reviewerA, { method: "POST" })).status).toBe(
        200,
      );
      const blocked = await ops(`/reports/${reportId}/actions`, reviewerB, {
        method: "POST",
        body: { action: "message_hold", reason: "scam", note: "check" },
      });
      expect(blocked.status).toBe(409);
      expect(await blocked.json()).toEqual({ error: "REPORT_CLAIMED" });
      const dismissBlocked = await ops(`/reports/${reportId}/status`, reviewerB, {
        method: "POST",
        body: { status: "dismissed", reason: "fine" },
      });
      expect(dismissBlocked.status).toBe(409);

      const held = await ops(`/reports/${reportId}/actions`, reviewerA, {
        method: "POST",
        body: { action: "message_hold", reason: "scam", note: "looks like presale scam" },
      });
      expect(held.status).toBe(200);

      const author = await connectConversation(a, conversationId);
      expect(
        (author.sync as ChannelSyncFrameShape).messages.find((item) => item.id === message.id),
      ).toMatchObject({ body: "dm me for presale", moderation: "held" });
      const peer = await connectConversation(b, conversationId);
      expect(
        (peer.sync as ChannelSyncFrameShape).messages.find((item) => item.id === message.id),
      ).toMatchObject({ body: null, moderation: "held" });
      // 对方不能对看不到的消息加表情。
      expect(
        (await peer.socket.rpc("react", { seq: message.seq, emoji: "👍", active: true })).ok,
      ).toBe(false);
    },
    TIMEOUT_MS,
  );
});

describe("群消息删除申诉成立后恢复（真 workerd）", () => {
  it(
    "运营删群消息 → 作者经群通知申诉 → 换人复核成立 → 消息原文恢复；禁言四档与撤权期限按角色",
    async () => {
      const owner = await groupUser();
      const author = await groupUser();
      const reporter = await groupUser();
      const { groupId, defaultChannelId } = await createGroup(owner);
      for (const user of [author, reporter])
        expect((await joinGroup(user, groupId)).status).toBe(200);
      const { socket } = await connectGroup(author, groupId, { watch: defaultChannelId });
      const sent = await sendGroupText(socket, defaultChannelId, "free airdrop, claim now");
      expect(sent.ok).toBe(true);
      const seq = (sent.result as { message: { seq: number } }).message.seq;
      const reported = await social(
        `/groups/${groupId}/channels/${defaultChannelId}/messages/${seq}/report`,
        "POST",
        { reason: "scam" },
        reporter.token,
      );
      expect(reported.status).toBe(201);
      const { reportId } = await reported.json<{ reportId: string }>();
      // 群举报经群 DO outbox 写进 D1。
      await flushGroupProjections(groupId);
      const reviewerA = await seedOperator("reviewer");
      const reviewerB = await seedOperator("reviewer");

      const removed = await ops(`/reports/${reportId}/actions`, reviewerA, {
        method: "POST",
        body: { action: "message_remove", reason: "scam", note: "phishing" },
      });
      expect(removed.status).toBe(200);
      const bodyOf = async () => {
        const page = await (
          await history(owner, groupId, defaultChannelId)
        ).json<{
          messages: { seq: number; body: string | null }[];
        }>();
        return page.messages.find((item) => item.seq === seq)?.body ?? null;
      };
      expect(await bodyOf()).toBeNull();

      const [notice] = (await groupView(author, groupId)).notices ?? [];
      if (notice === undefined) throw new Error("missing removal notice");
      const appealed = await social(
        "/appeals",
        "POST",
        { groupId, noticeId: notice.noticeId, message: "This was a real partner." },
        author.token,
      );
      expect(appealed.status).toBe(201);
      const { appeal } = await appealed.json<{ appeal: { appealId: string } }>();
      const decided = await ops(`/appeals/${appeal.appealId}/decision`, reviewerB, {
        method: "POST",
        body: { decision: "accepted", reason: "verified partner" },
      });
      expect(decided.status).toBe(200);
      expect(await decided.json()).toMatchObject({ revoked: true });
      expect(await bodyOf()).toBe("free airdrop, claim now");

      // 用户举报：禁言 7 天（四档之一）；审核员带 30 天到期的社交撤权放行、无期限 403。
      const userReport = await social(
        `/groups/${groupId}/users/${author.userId}/report`,
        "POST",
        { reason: "spam" },
        reporter.token,
      );
      const userReportId = (await userReport.json<{ reportId: string }>()).reportId;
      await flushGroupProjections(groupId);
      const noEnd = await ops(`/reports/${userReportId}/actions`, reviewerA, {
        method: "POST",
        body: { action: "social_suspend", reason: "spam", note: "spam wave" },
      });
      expect(noEnd.status).toBe(403);
      const timedOut = await ops(`/reports/${userReportId}/actions`, reviewerA, {
        method: "POST",
        body: {
          action: "member_timeout",
          durationSeconds: 7 * 24 * 60 * 60,
          reason: "spam",
          note: "spam wave",
        },
      });
      expect(timedOut.status).toBe(200);
      const secondReport = await social(
        `/groups/${groupId}/users/${author.userId}/report`,
        "POST",
        { reason: "harassment" },
        owner.token,
      );
      const secondReportId = (await secondReport.json<{ reportId: string }>()).reportId;
      await flushGroupProjections(groupId);
      const suspended = await ops(`/reports/${secondReportId}/actions`, reviewerA, {
        method: "POST",
        body: {
          action: "social_suspend",
          durationSeconds: 30 * 24 * 60 * 60,
          reason: "harassment",
          note: "repeat offender",
        },
      });
      expect(suspended.status).toBe(200);
      const settings = await env.SOCIAL_DB.prepare(
        "SELECT social_suspended_until FROM social_settings WHERE user_id=?",
      )
        .bind(author.userId)
        .first<{ social_suspended_until: string | null }>();
      expect(settings?.social_suspended_until).not.toBeNull();
    },
    TIMEOUT_MS,
  );
});
