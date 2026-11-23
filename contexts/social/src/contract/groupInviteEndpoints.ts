import { z } from "zod";

import { defineEndpoint } from "@sigla/contract-kit";

import {
  groupRoleSchema,
  GROUPS_API_BASE,
  groupVisibilitySchema,
  idParam,
  userIdParam,
} from "./base";
import { GROUP_HTTP_ERRORS, groupEndpointParts } from "./groupEndpoints";
import {
  EXAMPLE_GROUP_ID,
  EXAMPLE_OTHER_USER_ID,
  EXAMPLE_TIME,
  EXAMPLE_USER_ID,
  groupInvitationViewSchema,
  groupInviteLinkViewSchema,
  groupJoinRequestViewSchema,
} from "./groupViews";

/** 群邀请链接、入群申请与定向邀请（ADR-0278 §7，SIGLA-2307 / SIGLA-2329），挂在 `/api/social/v1/groups`。 */

const { errors, groupId } = groupEndpointParts;
const G = GROUPS_API_BASE;

// ── 邀请 ──

const inviteToken = z.string().min(1).max(64);

const EXAMPLE_INVITE_TOKEN = "01JD8Z7A1B2C3D4E5F6G7H8J9P";
const EXAMPLE_INVITE_LINK = {
  token: EXAMPLE_INVITE_TOKEN,
  createdBy: EXAMPLE_USER_ID,
  createdAt: EXAMPLE_TIME,
  expiresAt: "2026-11-27T08:00:00.000Z",
  maxUses: 10,
  uses: 2,
  revokedAt: null,
  active: true,
} as const;

/** 邀请链接落地页的公开预览：失效的链接仍回群名与拒绝码（`valid = false`）。 */
export const groupInvitePreviewEndpoint = defineEndpoint({
  method: "GET",
  path: `${G}/invite-links/:token`,
  request: z.strictObject({ token: inviteToken }),
  response: z.object({
    groupId: z.string(),
    name: z.string(),
    visibility: groupVisibilitySchema,
    memberCount: z.number().int(),
    approvalRequired: z.boolean(),
    valid: z.boolean(),
    error: z.exactOptional(z.enum(GROUP_HTTP_ERRORS)),
  }),
  errors,
  examples: [
    {
      name: "expired link",
      request: { token: EXAMPLE_INVITE_TOKEN },
      response: {
        groupId: EXAMPLE_GROUP_ID,
        name: "Sigla Traders",
        visibility: "private",
        memberCount: 12,
        approvalRequired: true,
        valid: false,
        error: "INVITE_EXPIRED",
      },
    },
  ],
});

/** 经邀请链接进群：开了审批就回 `requested`。 */
export const joinByInviteEndpoint = defineEndpoint({
  method: "POST",
  path: `${G}/invite-links/:token/join`,
  request: z.strictObject({ token: inviteToken }),
  response: z.object({
    status: z.enum(["joined", "requested"]),
    role: z.exactOptional(groupRoleSchema),
    requestId: z.exactOptional(z.string()),
  }),
  errors,
  examples: [
    {
      name: "approval required",
      request: { token: EXAMPLE_INVITE_TOKEN },
      response: { status: "requested", requestId: "01JD8Z7A1B2C3D4E5F6G7H8J9Q" },
    },
  ],
});

/** 邀请链接列表（admin 及以上）。 */
export const groupInviteLinksEndpoint = defineEndpoint({
  method: "GET",
  path: `${G}/:groupId/invite-links`,
  request: z.strictObject({ groupId }),
  response: z.array(groupInviteLinkViewSchema),
  errors,
  examples: [
    { name: "one link", request: { groupId: EXAMPLE_GROUP_ID }, response: [EXAMPLE_INVITE_LINK] },
  ],
});

/** 新建邀请链接（admin 及以上）：过期档 1d / 7d / 30d / never，次数档 1 / 10 / 50 / 不限。 */
export const createGroupInviteLinkEndpoint = defineEndpoint({
  method: "POST",
  path: `${G}/:groupId/invite-links`,
  request: z.strictObject({
    groupId,
    ttl: z.enum(["1d", "7d", "30d", "never"]),
    maxUses: z.exactOptional(z.union([z.literal(1), z.literal(10), z.literal(50), z.null()])),
  }),
  response: groupInviteLinkViewSchema,
  status: 201,
  errors,
  examples: [
    {
      name: "7 days, 10 uses",
      request: { groupId: EXAMPLE_GROUP_ID, ttl: "7d", maxUses: 10 },
      response: EXAMPLE_INVITE_LINK,
    },
  ],
});

/** 撤销邀请链接（admin 及以上，幂等）。 */
export const revokeGroupInviteLinkEndpoint = defineEndpoint({
  method: "DELETE",
  path: `${G}/:groupId/invite-links/:token`,
  request: z.strictObject({ groupId, token: inviteToken }),
  response: groupInviteLinkViewSchema,
  errors,
  examples: [
    {
      name: "revoked",
      request: { groupId: EXAMPLE_GROUP_ID, token: EXAMPLE_INVITE_TOKEN },
      response: { ...EXAMPLE_INVITE_LINK, revokedAt: EXAMPLE_TIME, active: false },
    },
  ],
});

/** 待审批的入群申请（moderator 及以上）。 */
export const groupJoinRequestsEndpoint = defineEndpoint({
  method: "GET",
  path: `${G}/:groupId/join-requests`,
  request: z.strictObject({ groupId }),
  response: z.array(groupJoinRequestViewSchema),
  errors,
  examples: [
    {
      name: "one pending",
      request: { groupId: EXAMPLE_GROUP_ID },
      response: [
        {
          requestId: "01JD8Z7A1B2C3D4E5F6G7H8J9Q",
          userId: EXAMPLE_OTHER_USER_ID,
          createdAt: EXAMPLE_TIME,
          status: "pending",
          linkCreatedBy: EXAMPLE_USER_ID,
          applicant: { username: "kai", displayName: null },
        },
      ],
    },
  ],
});

/** 审批 / 拒绝入群申请（moderator 及以上）。 */
export const decideGroupJoinRequestEndpoint = defineEndpoint({
  method: "POST",
  path: `${G}/:groupId/join-requests/:requestId`,
  request: z.strictObject({ groupId, requestId: idParam, action: z.enum(["approve", "reject"]) }),
  response: z.object({ joined: z.boolean() }),
  errors,
  examples: [
    {
      name: "approved",
      request: {
        groupId: EXAMPLE_GROUP_ID,
        requestId: "01JD8Z7A1B2C3D4E5F6G7H8J9Q",
        action: "approve",
      },
      response: { joined: true },
    },
  ],
});

export const GROUP_INVITATION_PRECHECK_REASON_VALUES = [
  "INVITE_POLICY",
  "ALREADY_MEMBER",
  "INVITATION_PENDING",
  "BANNED",
  "FORBIDDEN",
  "BAD_REQUEST",
  "GROUP_NOT_FOUND",
] as const;

/** 邀请指定用户前的预检（不落任何状态）。 */
export const groupInvitationPrecheckEndpoint = defineEndpoint({
  method: "GET",
  path: `${G}/:groupId/invitations/precheck`,
  request: z.strictObject({ groupId, userId: userIdParam }),
  response: z.object({
    allowed: z.boolean(),
    reason: z.enum(GROUP_INVITATION_PRECHECK_REASON_VALUES).nullable(),
  }),
  errors,
  examples: [
    {
      name: "already a member",
      request: { groupId: EXAMPLE_GROUP_ID, userId: EXAMPLE_OTHER_USER_ID },
      response: { allowed: false, reason: "ALREADY_MEMBER" },
    },
  ],
});

const EXAMPLE_INVITATION = {
  invitationId: "01JD8Z7A1B2C3D4E5F6G7H8J9R",
  inviterId: EXAMPLE_USER_ID,
  inviteeId: EXAMPLE_OTHER_USER_ID,
  createdAt: EXAMPLE_TIME,
  expiresAt: "2026-11-27T08:00:00.000Z",
  status: "pending",
} as const;

/** 成员邀请指定用户（先按对方的群邀请策略判）。 */
export const inviteGroupMemberEndpoint = defineEndpoint({
  method: "POST",
  path: `${G}/:groupId/invitations`,
  request: z.strictObject({ groupId, userId: userIdParam }),
  response: groupInvitationViewSchema,
  status: 201,
  errors,
  examples: [
    {
      name: "invited",
      request: { groupId: EXAMPLE_GROUP_ID, userId: EXAMPLE_OTHER_USER_ID },
      response: EXAMPLE_INVITATION,
    },
  ],
});

/** 接受 / 拒绝发给我的群邀请。 */
export const respondGroupInvitationEndpoint = defineEndpoint({
  method: "POST",
  path: `${G}/:groupId/invitations/:invitationId`,
  request: z.strictObject({ groupId, invitationId: idParam, accept: z.boolean() }),
  response: z.object({ joined: z.boolean() }),
  errors,
  examples: [
    {
      name: "accepted",
      request: {
        groupId: EXAMPLE_GROUP_ID,
        invitationId: EXAMPLE_INVITATION.invitationId,
        accept: true,
      },
      response: { joined: true },
    },
  ],
});
