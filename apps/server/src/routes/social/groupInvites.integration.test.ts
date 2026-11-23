/// <reference types="@cloudflare/vitest-pool-workers/types" />
/**
 * 私密群（SIGLA-2307，ADR-0278 §7 / ADR-0281 §2 §6）在真 workerd 里的端到端：
 * 邀请链接过期 / 用完 / 撤销被拒；开了审批生成入群申请、moderator 通过后入群；成员发群邀请、接受 / 拒绝；
 * 满员拒绝；私密群 `all` 的 60 秒合并摘要在窗口到期后只投一条，并以 `group_digest` 进推送队列。
 */
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import type { GroupInboxEntryView } from "@sigla/social/server";

import { resetUsers } from "../users/testing/pairingTestKit";
import { connectInbox, follow, resetSocial, type DmUser } from "./testing/dmTestKit";
import {
  connectGroup,
  createInviteLink,
  createPrivateGroup,
  decideJoinRequest,
  execGroupSql,
  flushGroupProjections,
  groupUser,
  inviteMember,
  joinByInvite,
  joinRequests,
  pendingGroupDigests,
  resetGroups,
  respondInvitation,
  runGroupDigest,
  sendGroupText,
  social,
} from "./testing/groupTestKit";
import { holdSocialLane, pendingSocialPushes, takeSocialPushes } from "./testing/socialPushKit";

const TIMEOUT_MS = 30_000;

beforeEach(async () => {
  await resetUsers();
  await resetSocial();
  await resetGroups();
  await takeSocialPushes();
  holdSocialLane();
});

async function inboxGroups(userId: string): Promise<readonly GroupInboxEntryView[]> {
  return env.SOCIAL_INBOX.getByName(userId).groupEntries();
}

/** 建链接后把 outbox 投完（token → 群 ID 的 D1 索引要在预览 / 进群前可用）。 */
async function inviteLinkOf(owner: DmUser, groupId: string, maxUses: number | null = null) {
  const link = await createInviteLink(owner, groupId, { maxUses });
  await flushGroupProjections(groupId);
  return link;
}

describe("私密群邀请链接（SIGLA-2307）", () => {
  it("过期 / 用完 / 撤销的链接被拒", { timeout: TIMEOUT_MS }, async () => {
    const owner = await groupUser();
    const guest = await groupUser();
    const { groupId } = await createPrivateGroup(owner);

    const expired = await inviteLinkOf(owner, groupId);
    await execGroupSql(
      groupId,
      "UPDATE group_invite_links SET expires_at = ? WHERE token = ?",
      "2020-01-01T00:00:00.000Z",
      expired.token,
    );
    const expiredResponse = await joinByInvite(guest, expired.token);
    expect(expiredResponse.status).toBe(410);
    expect(await expiredResponse.json()).toEqual({ error: "INVITE_EXPIRED" });

    const usedUp = await inviteLinkOf(owner, groupId, 1);
    expect((await joinByInvite(guest, usedUp.token)).status).toBe(200);
    const late = await groupUser();
    const exhausted = await joinByInvite(late, usedUp.token);
    expect(exhausted.status).toBe(410);
    expect(await exhausted.json()).toEqual({ error: "INVITE_EXHAUSTED" });

    const revoked = await inviteLinkOf(owner, groupId);
    const revoke = await social(
      `/groups/${groupId}/invite-links/${revoked.token}`,
      "DELETE",
      undefined,
      owner.token,
    );
    expect(revoke.status).toBe(200);
    const denied = await joinByInvite(late, revoked.token);
    expect(denied.status).toBe(410);
    expect(await denied.json()).toEqual({ error: "INVITE_REVOKED" });

    // token 形状非法：与预览 / 加入同口径 404 INVITE_NOT_FOUND，不进群 DO（SIG-23）。
    const malformed = await social(
      `/groups/${groupId}/invite-links/not-a-token`,
      "DELETE",
      undefined,
      owner.token,
    );
    expect(malformed.status).toBe(404);
    expect(await malformed.json()).toEqual({ error: "INVITE_NOT_FOUND" });
    // 先鉴权：未登录撤销畸形 token 回 401，不先暴露 token 校验结果。
    const anonymous = await social(`/groups/${groupId}/invite-links/not-a-token`, "DELETE");
    expect(anonymous.status).toBe(401);
  });

  it("需要审批：链接生成申请，moderator 通过后入群", { timeout: TIMEOUT_MS }, async () => {
    const owner = await groupUser();
    const applicant = await groupUser();
    const { groupId } = await createPrivateGroup(owner, { approvalRequired: true });
    const link = await inviteLinkOf(owner, groupId);

    const requested = await joinByInvite(applicant, link.token);
    expect(requested.status).toBe(200);
    expect(await requested.json()).toMatchObject({ status: "requested" });
    // 申请不进申请人的会话列表（ADR-0281 §2）。
    expect(await inboxGroups(applicant.userId)).toEqual([]);

    const requests = await joinRequests(owner, groupId);
    expect(requests).toHaveLength(1);
    const approved = await decideJoinRequest(owner, groupId, requests[0]!.requestId, "approve");
    expect(approved.status).toBe(200);
    await flushGroupProjections(groupId);

    const [entry] = await inboxGroups(applicant.userId);
    expect(entry?.state).toBe("active");
    expect(entry?.name).toBe("Private traders");
  });

  it("满员时链接直接加入被拒", { timeout: TIMEOUT_MS }, async () => {
    const owner = await groupUser();
    const guest = await groupUser();
    const { groupId } = await createPrivateGroup(owner);
    const link = await inviteLinkOf(owner, groupId);
    await execGroupSql(groupId, "UPDATE group_profile SET member_count = 5000");

    const full = await joinByInvite(guest, link.token);
    expect(full.status).toBe(409);
    expect(await full.json()).toEqual({ error: "GROUP_FULL" });
  });
});

describe("群邀请（SIGLA-2307）", () => {
  it("邀请进 Requests 分区，接受即入群", { timeout: TIMEOUT_MS }, async () => {
    const owner = await groupUser();
    const friend = await groupUser();
    const { groupId } = await createPrivateGroup(owner);

    const sent = await inviteMember(owner, groupId, friend.userId);
    expect(sent.status).toBe(201);
    const invitation = await sent.json<{ invitationId: string }>();

    const [invited] = await inboxGroups(friend.userId);
    expect(invited?.state).toBe("invited");
    expect(invited?.invitedBy).toBe(owner.userId);
    expect(invited?.invitationId).toBe(invitation.invitationId);

    const accepted = await respondInvitation(friend, groupId, invitation.invitationId, true);
    expect(accepted.status).toBe(200);
    await flushGroupProjections(groupId);
    const [joined] = await inboxGroups(friend.userId);
    expect(joined?.state).toBe("active");
  });

  it("拒绝后邀请行从 Requests 消失", { timeout: TIMEOUT_MS }, async () => {
    const owner = await groupUser();
    const friend = await groupUser();
    const { groupId } = await createPrivateGroup(owner);
    const sent = await inviteMember(owner, groupId, friend.userId);
    const invitation = await sent.json<{ invitationId: string }>();

    const declined = await respondInvitation(friend, groupId, invitation.invitationId, false);
    expect(declined.status).toBe(200);
    expect(await inboxGroups(friend.userId)).toEqual([]);
  });

  it(
    "对方的群邀请策略为 following 时只放行对方关注的人（关注图读 SOCIAL_DB）",
    { timeout: TIMEOUT_MS },
    async () => {
      const owner = await groupUser();
      const friend = await groupUser();
      const { groupId } = await createPrivateGroup(owner);
      const settings = await social(
        "/settings",
        "PATCH",
        { groupInvitePolicy: "following" },
        friend.token,
      );
      expect(settings.status).toBe(200);

      const denied = await inviteMember(owner, groupId, friend.userId);
      expect(denied.status).toBe(403);
      expect(await denied.json()).toEqual({ error: "INVITE_POLICY" });

      await follow(friend, owner);
      const edge = await env.SOCIAL_DB.prepare(
        "SELECT 1 AS present FROM user_follows WHERE follower_id = ? AND followee_id = ?",
      )
        .bind(friend.userId, owner.userId)
        .first();
      expect(edge).not.toBeNull();
      expect((await inviteMember(owner, groupId, friend.userId)).status).toBe(201);
    },
  );

  it("对方的群邀请策略为 nobody 时拒绝邀请", { timeout: TIMEOUT_MS }, async () => {
    const owner = await groupUser();
    const friend = await groupUser();
    const { groupId } = await createPrivateGroup(owner);
    const settings = await social(
      "/settings",
      "PATCH",
      { groupInvitePolicy: "nobody" },
      friend.token,
    );
    expect(settings.status).toBe(200);

    const denied = await inviteMember(owner, groupId, friend.userId);
    expect(denied.status).toBe(403);
    expect(await denied.json()).toEqual({ error: "INVITE_POLICY" });
  });
});

describe("私密群 all 摘要（SIGLA-2307）", () => {
  it("60 秒窗口内合并成一条，窗口到期只投一次", { timeout: TIMEOUT_MS }, async () => {
    const owner = await groupUser();
    const member = await groupUser();
    const { groupId, defaultChannelId } = await createPrivateGroup(owner);
    const link = await inviteLinkOf(owner, groupId);
    await joinByInvite(member, link.token);
    await flushGroupProjections(groupId);

    const inbox = await connectInbox(member);
    const notify = await inbox.socket.inboxRpc("groupNotify", { groupId, notify: "all" });
    expect(notify.ok).toBe(true);

    const { socket } = await connectGroup(owner, groupId, { watch: defaultChannelId });
    await sendGroupText(socket, defaultChannelId, "first");
    await sendGroupText(socket, defaultChannelId, "second");
    // 窗口未到期：两条合并在一行，还没有投递。
    expect(await pendingGroupDigests(groupId)).toEqual([
      { userId: member.userId, count: 2, attempts: 0, nextAttemptAt: expect.any(Number) },
    ]);
    expect(
      (await pendingSocialPushes()).filter(
        (item) => (item.body as { kind?: string }).kind === "group_digest",
      ),
    ).toHaveLength(0);

    await runGroupDigest(groupId);
    const digests = (await pendingSocialPushes()).filter(
      (item) => (item.body as { kind?: string }).kind === "group_digest",
    );
    expect(digests).toHaveLength(1);
    const target = await env.SOCIAL_INBOX.getByName(member.userId).groupDigestPushTarget({
      groupId,
      messageId: (digests[0]!.body as { messageId: string }).messageId,
    });
    expect(target?.digest.count).toBe(2);
  });
});
