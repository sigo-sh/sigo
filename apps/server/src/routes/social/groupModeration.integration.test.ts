/**
 * 群内处置（ADR-0278 §5 §8、ADR-0282 §4，SIGLA-2305）在真 workerd 里的端到端：
 * 权限矩阵的高一级才能处置低一级、封禁后在线连接被关且再领票被拒、禁言期内发言被拒、待审消息对他人折叠、
 * 删除带图消息回收 R2 对象、审计含消息快照、被处置者收到通知、社交撤权在群里生效并推送到在线连接。
 * 只从用户可观察面断言：HTTP 回包、分片 WS 的关闭 / 拒绝码、历史页、群视图通知与会话读图。
 */
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ops, seedOperator, setupOps, teardownOps } from "../ops/testing/opsTestKit";
import { clock, resetUsers, runtime } from "../users/testing/pairingTestKit";
import {
  connectGroup,
  createGroup,
  execGroupSql,
  flushGroupProjections,
  groupUser,
  groupView,
  historyPage,
  joinGroup,
  readGroupMedia,
  resetGroups,
  resetSocial,
  sendGroupImages,
  sendGroupText,
  social,
  TINY_PNG,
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

function moderateMessage(
  user: DmUser,
  groupId: string,
  channelId: string,
  seq: number,
  body: Record<string, unknown>,
) {
  return social(
    `/groups/${groupId}/moderation/messages/${channelId}/${seq}`,
    "POST",
    body,
    user.token,
  );
}

function moderateMember(
  user: DmUser,
  groupId: string,
  targetUserId: string,
  body: Record<string, unknown>,
) {
  return social(`/groups/${groupId}/moderation/members/${targetUserId}`, "POST", body, user.token);
}

async function promote(groupId: string, userId: string, role: "admin" | "moderator") {
  await execGroupSql(groupId, "UPDATE group_members SET role = ? WHERE user_id = ?", role, userId);
}

async function auditRows(groupId: string) {
  return runInDurableObject(env.SOCIAL_GROUP.getByName(groupId), (_instance, state) =>
    state.storage.sql
      .exec<{
        action: string;
        actor_id: string;
        actor_kind: string;
        actor_role: string | null;
        target_user_id: string | null;
        reason: string;
        message_snapshot_json: string | null;
      }>(
        "SELECT action, actor_id, actor_kind, actor_role, target_user_id, reason, message_snapshot_json FROM group_governance_audit ORDER BY created_at, audit_id",
      )
      .toArray(),
  );
}

async function noticeRows(groupId: string, userId: string) {
  return runInDurableObject(env.SOCIAL_GROUP.getByName(groupId), (_instance, state) =>
    state.storage.sql
      .exec<{ kind: string; reason: string; expires_at: string | null; appealable: number }>(
        "SELECT kind, reason, expires_at, appealable FROM group_member_notices WHERE user_id = ? ORDER BY created_at, notice_id",
        userId,
      )
      .toArray(),
  );
}

describe("权限矩阵（真 workerd）", () => {
  it(
    "moderator 不能禁言 moderator；admin 能封禁成员，在线连接被关、再领票 403 BANNED、群视图只给封禁提示与通知",
    async () => {
      const owner = await groupUser();
      const admin = await groupUser();
      const modA = await groupUser();
      const modB = await groupUser();
      const { groupId, defaultChannelId } = await createGroup(owner);
      for (const user of [admin, modA, modB])
        expect((await joinGroup(user, groupId)).status).toBe(200);
      await promote(groupId, admin.userId, "admin");
      await promote(groupId, modA.userId, "moderator");
      await promote(groupId, modB.userId, "moderator");

      // moderator 不能禁言 moderator（同级）。
      const sameRank = await moderateMember(modA, groupId, modB.userId, {
        action: "timeout",
        reason: "spam",
        durationSeconds: 600,
      });
      expect(sameRank.status).toBe(403);
      expect(await sameRank.json()).toMatchObject({ error: "FORBIDDEN" });

      const { socket } = await connectGroup(modB, groupId, { watch: defaultChannelId });
      const banned = await moderateMember(admin, groupId, modB.userId, {
        action: "ban",
        reason: "scam",
        detail: "fake support",
      });
      expect(banned.status).toBe(200);
      // 在线连接被分片关闭（撤权帧 + 4001）。
      expect(await socket.closed).toBe(4001);
      // 再领票被拒（封禁优先于成员资格）。
      const retryResponse = await social(
        `/groups/${groupId}/connect`,
        "POST",
        undefined,
        modB.token,
      );
      expect(retryResponse.status).toBe(403);
      expect(await retryResponse.json()).toMatchObject({ error: "BANNED" });

      const view = await groupView(modB, groupId);
      expect(view).toMatchObject({ banned: true, myRole: null });
      expect(view.notices?.[0]).toMatchObject({ kind: "ban", reason: "scam", appealable: true });

      const audit = await auditRows(groupId);
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({
        action: "member_ban",
        actor_id: admin.userId,
        actor_kind: "member",
        actor_role: "admin",
        target_user_id: modB.userId,
        reason: "scam",
      });
      expect(await noticeRows(groupId, modB.userId)).toMatchObject([
        { kind: "ban", reason: "scam", appealable: 1 },
      ]);
    },
    TIMEOUT_MS,
  );
});

describe("解除禁言（SIGLA-2334）", () => {
  it(
    "moderator 提前解除成员禁言：到期时刻清空、审计记 member_untimeout；普通成员不能解除；重复解除幂等不再记审计",
    async () => {
      const owner = await groupUser();
      const mod = await groupUser();
      const member = await groupUser();
      const bystander = await groupUser();
      const { groupId } = await createGroup(owner);
      for (const user of [mod, member, bystander])
        expect((await joinGroup(user, groupId)).status).toBe(200);
      await promote(groupId, mod.userId, "moderator");

      const muted = await moderateMember(mod, groupId, member.userId, {
        action: "timeout",
        reason: "spam",
        durationSeconds: 3_600,
      });
      expect(muted.status).toBe(200);
      const timedOutUntil = async () =>
        (
          await runInDurableObject(env.SOCIAL_GROUP.getByName(groupId), (_instance, state) =>
            state.storage.sql
              .exec<{ timed_out_until: string | null }>(
                "SELECT timed_out_until FROM group_members WHERE user_id = ?",
                member.userId,
              )
              .toArray(),
          )
        )[0]?.timed_out_until;
      expect(await timedOutUntil()).not.toBeNull();

      // 普通成员够不到 moderator 门槛。
      const denied = await moderateMember(bystander, groupId, member.userId, {
        action: "untimeout",
        reason: "other",
      });
      expect(denied.status).toBe(403);

      // 先把禁言前后的投影都刷完，确保下面的闹钟只可能来自解除禁言本身。
      await flushGroupProjections(groupId);
      const lifted = await moderateMember(mod, groupId, member.userId, {
        action: "untimeout",
        reason: "other",
      });
      expect(lifted.status).toBe(200);
      expect(await timedOutUntil()).toBeNull();
      // 成员列表读的是 SOCIAL_DB 投影：解除禁言必须自己挂上投影闹钟，不手动刷也会收敛（不能等下一次无关写入顺带刷）。
      await vi.waitFor(
        async () => {
          const listed = (await (
            await social(`/groups/${groupId}/members`, "GET", undefined, mod.token)
          ).json()) as { members: { userId: string; timedOutUntil?: string | null }[] };
          expect(
            listed.members.find((row) => row.userId === member.userId)?.timedOutUntil ?? null,
          ).toBeNull();
        },
        { timeout: 5_000, interval: 100 },
      );

      const again = await moderateMember(mod, groupId, member.userId, {
        action: "untimeout",
        reason: "other",
      });
      expect(again.status).toBe(200);
      expect((await auditRows(groupId)).map((row) => row.action)).toEqual([
        "member_timeout",
        "member_untimeout",
      ]);
      // 解除不给被处置者再发通知（只有原禁言那条）。
      expect(await noticeRows(groupId, member.userId)).toMatchObject([{ kind: "timeout" }]);
    },
    TIMEOUT_MS,
  );
});

describe("消息处置", () => {
  it(
    "staff 删消息：作者收到通知、审计存正文快照；标待审对他人折叠、作者看原文；禁言期内发言被拒",
    async () => {
      const owner = await groupUser();
      const mod = await groupUser();
      const author = await groupUser();
      const viewer = await groupUser();
      const { groupId, defaultChannelId: channelId } = await createGroup(owner);
      for (const user of [mod, author, viewer])
        expect((await joinGroup(user, groupId)).status).toBe(200);
      await promote(groupId, mod.userId, "moderator");
      const sAuthor = await connectGroup(author, groupId, { watch: channelId });
      const sMod = await connectGroup(mod, groupId, { watch: channelId });

      const first = await sendGroupText(sAuthor.socket, channelId, "send 1 ETH to 0xabc");
      expect(first).toMatchObject({ ok: true });
      const firstSeq = (first.result as { message: { seq: number } }).message.seq;
      const removed = await moderateMessage(mod, groupId, channelId, firstSeq, {
        action: "remove",
        reason: "scam",
        detail: "address phishing",
      });
      expect(removed.status).toBe(200);
      const removedMessage = (await removed.json<{ message: { deletedAt: string | null } }>())
        .message;
      expect(removedMessage.deletedAt).not.toBeNull();

      // 审计含被处置消息快照（正文 / 发送者）。
      const [removeAudit] = await auditRows(groupId);
      expect(removeAudit).toBeDefined();
      expect(removeAudit).toMatchObject({
        action: "message_remove",
        actor_id: mod.userId,
        actor_role: "moderator",
        target_user_id: author.userId,
        reason: "scam",
      });
      expect(JSON.parse(removeAudit!.message_snapshot_json ?? "{}")).toMatchObject({
        seq: firstSeq,
        senderId: author.userId,
        body: "send 1 ETH to 0xabc",
      });
      // 被处置者收到通知。
      expect(await noticeRows(groupId, author.userId)).toMatchObject([
        { kind: "message_removed", reason: "scam", appealable: 1 },
      ]);
      expect((await groupView(author, groupId)).notices?.[0]).toMatchObject({
        kind: "message_removed",
        reason: "scam",
      });

      // 标待审：其他人看不到正文，作者本人看得到原文。
      const second = await sendGroupText(sAuthor.socket, channelId, "buy now, guaranteed");
      const secondSeq = (second.result as { message: { seq: number } }).message.seq;
      expect(
        (
          await moderateMessage(mod, groupId, channelId, secondSeq, {
            action: "hold",
            reason: "spam",
          })
        ).status,
      ).toBe(200);
      const otherPage = await historyPage(viewer, groupId, channelId);
      const otherHeld = otherPage.messages.find((message) => message.seq === secondSeq);
      expect(otherHeld).toMatchObject({ moderation: "held", body: null });
      expect(otherHeld?.attachments).toEqual([]);
      const authorPage = await historyPage(author, groupId, channelId);
      const authorHeld = authorPage.messages.find((message) => message.seq === secondSeq);
      expect(authorHeld).toMatchObject({ moderation: "held", body: "buy now, guaranteed" });
      expect(await noticeRows(groupId, author.userId)).toMatchObject([
        { kind: "message_removed", reason: "scam" },
        { kind: "message_held", reason: "spam" },
      ]);

      // 禁言 10 分钟：期内发言被拒 TIMED_OUT 并带剩余秒数。
      const timed = await moderateMember(mod, groupId, author.userId, {
        action: "timeout",
        reason: "spam",
        durationSeconds: 600,
      });
      expect(timed.status).toBe(200);
      const denied = await sendGroupText(sAuthor.socket, channelId, "let me talk");
      expect(denied).toMatchObject({ ok: false, error: "TIMED_OUT" });
      // 剩余 = 600 − 禁言以来流逝的秒数。禁言起点按注入的应用时钟（本文件钉在 START），群 DO 按真时钟判：下限按两者实测差算，
      // 不赌本文件从开跑到这里不到 10 秒（负载下会超，SIGLA-2321）
      const elapsedSeconds = Math.ceil((Date.now() - clock.now()) / 1000);
      expect(denied.retryAfterSeconds).toBeGreaterThanOrEqual(600 - elapsedSeconds - 1);
      expect(denied.retryAfterSeconds).toBeLessThanOrEqual(600);
      expect(await noticeRows(groupId, author.userId)).toMatchObject([
        { kind: "message_removed", reason: "scam" },
        { kind: "message_held", reason: "spam" },
        { kind: "timeout", reason: "spam", appealable: 1 },
      ]);
      sAuthor.socket.close();
      sMod.socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "删除带图消息：图片对象从 R2 回收、会话读 404、历史与 held/removed 视图不带附件 URL、审计留附件元数据",
    async () => {
      const owner = await groupUser();
      const mod = await groupUser();
      const author = await groupUser();
      const { groupId, defaultChannelId: channelId } = await createGroup(owner);
      for (const user of [mod, author]) expect((await joinGroup(user, groupId)).status).toBe(200);
      await promote(groupId, mod.userId, "moderator");
      const sAuthor = await connectGroup(author, groupId, { watch: channelId });
      const upload = await uploadGroupImage(author, groupId, channelId, TINY_PNG);
      const sent = await sendGroupImages(sAuthor.socket, channelId, [upload.token]);
      expect(sent).toMatchObject({ ok: true });
      const message = (sent.result as { message: { id: string; seq: number } }).message;
      const mediaPath = `/api/social/v1/groups/${groupId}/media/${message.id}/0`;
      expect((await readGroupMedia(mediaPath, author.token)).status).toBe(200);

      const removed = await moderateMessage(mod, groupId, channelId, message.seq, {
        action: "remove",
        reason: "illegal",
      });
      expect(removed.status).toBe(200);
      // 会话读立即 404（对象回收 outbox 到点删；读路径先按审核状态拒）。
      expect((await readGroupMedia(mediaPath, author.token)).status).toBe(404);
      // 等闹钟把 R2 对象删掉。
      await runDurableObjectAlarm(env.SOCIAL_GROUP.getByName(groupId));
      const page = await historyPage(author, groupId, channelId);
      const tombstone = page.messages.find((candidate) => candidate.seq === message.seq);
      expect(tombstone?.attachments).toEqual([]);
      const [audit] = await auditRows(groupId);
      const snapshot = JSON.parse(audit?.message_snapshot_json ?? "{}");
      expect(snapshot.attachments).toMatchObject([{ position: 0, mime: "image/png" }]);
      expect(JSON.stringify(snapshot)).not.toContain("group-media/");
      sAuthor.socket.close();
    },
    TIMEOUT_MS,
  );
});

describe("社交撤权在群里生效", () => {
  it(
    "运营撤权：在线连接被关，再领票刷新快照后发言被拒 SOCIAL_SUSPENDED，群视图带撤权通知",
    async () => {
      const owner = await groupUser();
      const member = await groupUser();
      const { groupId, defaultChannelId: channelId } = await createGroup(owner);
      expect((await joinGroup(member, groupId)).status).toBe(200);
      const { socket } = await connectGroup(member, groupId, { watch: channelId });
      // 成员关系投影先落到 SOCIAL_DB（运营撤权按它逐个通知群 DO）。
      await flushGroupProjections(groupId);

      const suspended = await ops(
        `/users/${member.userId}/dm-suspension`,
        await seedOperator("lead"),
        {
          method: "PUT",
          body: { suspended: true, reason: "spam", note: "raid" },
        },
      );
      expect(suspended.status).toBe(200);
      expect(await socket.closed).toBe(4001);
      await runDurableObjectAlarm(env.SOCIAL_GROUP.getByName(groupId));

      // 再领票：快照刷新为撤权；发言被拒，表情也不能点（发送规则 R1 同一判据）。
      const reconnected = await connectGroup(member, groupId, { watch: channelId });
      const denied = await sendGroupText(reconnected.socket, channelId, "still here");
      expect(denied).toMatchObject({ ok: false, error: "SOCIAL_SUSPENDED" });
      const view = await groupView(member, groupId);
      expect(view.notices?.some((notice) => notice.kind === "social_suspended")).toBe(true);
      // 撤权现状随群视图下发（SIGLA-2331）：撤权通知是历史，解除后壳按它收起通知、恢复输入区。
      expect(view.socialSuspended).toBe(true);
      reconnected.socket.close();

      const lifted = await ops(
        `/users/${member.userId}/dm-suspension`,
        await seedOperator("lead"),
        {
          method: "PUT",
          body: { suspended: false, note: "raid" },
        },
      );
      expect(lifted.status).toBe(200);
      await runDurableObjectAlarm(env.SOCIAL_GROUP.getByName(groupId));
      expect((await groupView(member, groupId)).socialSuspended).toBe(false);
    },
    TIMEOUT_MS,
  );
});
