/// <reference types="@cloudflare/vitest-pool-workers/types" />
/**
 * 群邀请与入群申请的资料快照（SIGLA-2329）：收件箱 invited 行带群图标 / 成员数 / 邀请人展示名；
 * 入群申请带申请人资料与链接创建者；邀请指定用户前的预检（只读、不落状态）。
 */
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import type {
  GroupInboxEntryView,
  GroupInvitationPrecheck,
  GroupJoinRequestView,
} from "@sigla/social/server";

import { app, resetUsers, runtime } from "../users/testing/pairingTestKit";
import {
  createInviteLink,
  createPrivateGroup,
  flushGroupProjections,
  groupUser,
  inviteMember,
  joinByInvite,
  resetGroups,
  resetSocial,
  respondInvitation,
  social,
  TINY_PNG,
  type DmUser,
} from "./testing/groupTestKit";

const TIMEOUT_MS = 30_000;

beforeEach(async () => {
  await resetUsers();
  await resetSocial();
  await resetGroups();
});

async function inboxGroups(userId: string): Promise<readonly GroupInboxEntryView[]> {
  return env.SOCIAL_INBOX.getByName(userId).groupEntries();
}

async function precheck(user: DmUser, groupId: string, userId: string) {
  const response = await social(
    `/groups/${groupId}/invitations/precheck?userId=${userId}`,
    "GET",
    undefined,
    user.token,
  );
  expect(response.status).toBe(200);
  return response.json<GroupInvitationPrecheck>();
}

describe("收件箱 invited 条目快照", () => {
  it(
    "带群图标读路径、成员数与邀请人展示名；接受后快照清掉",
    async () => {
      const owner = await groupUser();
      const member = await groupUser();
      const friend = await groupUser();
      const { groupId } = await createPrivateGroup(owner);
      const link = await createInviteLink(owner, groupId);
      expect((await joinByInvite(member, link.token)).status).toBe(200);
      const icon = await app.request(
        `/api/social/v1/groups/${groupId}/icon`,
        {
          method: "POST",
          body: TINY_PNG as unknown as BodyInit,
          headers: { Authorization: `Bearer ${owner.token}`, "Content-Type": "image/png" },
        },
        runtime,
      );
      const { iconUrl } = await icon.json<{ iconUrl: string }>();

      const sent = await inviteMember(member, groupId, friend.userId);
      expect(sent.status).toBe(201);
      const { invitationId } = await sent.json<{ invitationId: string }>();
      const [invited] = await inboxGroups(friend.userId);
      expect(invited).toMatchObject({
        state: "invited",
        invitedBy: member.userId,
        inviteIconUrl: iconUrl,
        inviteMemberCount: 2,
        inviteInviterName: member.username,
        visibility: "private",
      });

      expect((await respondInvitation(friend, groupId, invitationId, true)).status).toBe(200);
      await flushGroupProjections(groupId);
      const [joined] = await inboxGroups(friend.userId);
      expect(joined).toMatchObject({
        state: "active",
        inviteIconUrl: null,
        inviteMemberCount: null,
        inviteInviterName: null,
      });
    },
    TIMEOUT_MS,
  );
});

describe("入群申请带申请人信息", () => {
  it(
    "列表带申请人用户名与链接创建者",
    async () => {
      const owner = await groupUser();
      const applicant = await groupUser();
      const { groupId } = await createPrivateGroup(owner, { approvalRequired: true });
      const link = await createInviteLink(owner, groupId);
      expect((await joinByInvite(applicant, link.token)).status).toBe(200);
      const response = await social(
        `/groups/${groupId}/join-requests`,
        "GET",
        undefined,
        owner.token,
      );
      expect(response.status).toBe(200);
      const [request] = await response.json<readonly GroupJoinRequestView[]>();
      expect(request).toMatchObject({
        userId: applicant.userId,
        linkCreatedBy: owner.userId,
        applicant: { username: applicant.username, displayName: null },
      });
    },
    TIMEOUT_MS,
  );
});

describe("邀请前预检", () => {
  it(
    "允许 / 已在群里 / 已有待接受邀请 / 被封禁 / 对方策略不允许 / 非成员；预检不落状态",
    async () => {
      const owner = await groupUser();
      const member = await groupUser();
      const friend = await groupUser();
      const closed = await groupUser();
      const banned = await groupUser();
      const outsider = await groupUser();
      const { groupId } = await createPrivateGroup(owner);
      const link = await createInviteLink(owner, groupId);
      expect((await joinByInvite(member, link.token)).status).toBe(200);
      expect((await joinByInvite(banned, link.token)).status).toBe(200);
      expect(
        (
          await social(
            `/groups/${groupId}/moderation/members/${banned.userId}`,
            "POST",
            { action: "ban", reason: "spam" },
            owner.token,
          )
        ).status,
      ).toBe(200);
      expect(
        (await social("/settings", "PATCH", { groupInvitePolicy: "nobody" }, closed.token)).status,
      ).toBe(200);

      expect(await precheck(owner, groupId, friend.userId)).toEqual({
        allowed: true,
        reason: null,
      });
      // 预检不落状态：对方收件箱没有邀请行。
      expect(await inboxGroups(friend.userId)).toEqual([]);
      expect(await precheck(owner, groupId, member.userId)).toEqual({
        allowed: false,
        reason: "ALREADY_MEMBER",
      });
      expect(await precheck(owner, groupId, banned.userId)).toEqual({
        allowed: false,
        reason: "BANNED",
      });
      expect(await precheck(owner, groupId, closed.userId)).toEqual({
        allowed: false,
        reason: "INVITE_POLICY",
      });
      expect(await precheck(owner, groupId, owner.userId)).toEqual({
        allowed: false,
        reason: "BAD_REQUEST",
      });
      expect((await inviteMember(owner, groupId, friend.userId)).status).toBe(201);
      expect(await precheck(member, groupId, friend.userId)).toEqual({
        allowed: false,
        reason: "INVITATION_PENDING",
      });
      // 非成员问私密群：与「群不存在」同答 404，不从预检里泄露存在性。
      const probe = await social(
        `/groups/${groupId}/invitations/precheck?userId=${friend.userId}`,
        "GET",
        undefined,
        outsider.token,
      );
      expect(probe.status).toBe(404);
    },
    TIMEOUT_MS,
  );
});
