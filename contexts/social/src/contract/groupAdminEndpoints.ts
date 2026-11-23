import { z } from "zod";

import { defineEndpoint } from "@sigla/contract-kit";

import {
  channelAudienceSchema,
  channelPostPolicySchema,
  groupRoleSchema,
  GROUPS_API_BASE,
  userIdParam,
} from "./base";
import { groupEndpointParts } from "./groupEndpoints";
import {
  EXAMPLE_CHANNEL_ID,
  EXAMPLE_GROUP_ID,
  EXAMPLE_GROUP_VIEW,
  EXAMPLE_OTHER_USER_ID,
  EXAMPLE_TIME,
  EXAMPLE_USER_ID,
  groupBanViewSchema,
  groupChannelViewSchema,
  groupMemberViewSchema,
  groupViewSchema,
} from "./groupViews";

/** 群管理（成员 / 频道 / 角色）（SIGLA-2308 起），挂在 `/api/social/v1/groups`。 */

const { errors, groupId, channelId } = groupEndpointParts;
const G = GROUPS_API_BASE;

// ── 管理 ──

/** 成员列表（成员与运营账号可读）：`q` = 用户名前缀搜索，`cursor` = 上一页的 `nextCursor`。 */
export const groupMembersEndpoint = defineEndpoint({
  method: "GET",
  path: `${G}/:groupId/members`,
  request: z.strictObject({
    groupId,
    q: z.exactOptional(z.string().max(40)),
    cursor: z.exactOptional(z.string().max(512)),
  }),
  response: z.object({
    members: z.array(groupMemberViewSchema),
    nextCursor: z.string().nullable(),
    staffCount: z.exactOptional(z.number().int()),
  }),
  errors,
  examples: [
    {
      name: "first page",
      request: { groupId: EXAMPLE_GROUP_ID },
      response: {
        members: [
          { userId: EXAMPLE_USER_ID, role: "owner", joinedAt: EXAMPLE_TIME, timedOutUntil: null },
        ],
        nextCursor: null,
        staffCount: 1,
      },
    },
  ],
});

/** 封禁名单（admin 及以上）。 */
export const groupBansEndpoint = defineEndpoint({
  method: "GET",
  path: `${G}/:groupId/bans`,
  request: z.strictObject({ groupId }),
  response: z.object({ bans: z.array(groupBanViewSchema) }),
  errors,
  examples: [
    {
      name: "one ban",
      request: { groupId: EXAMPLE_GROUP_ID },
      response: {
        bans: [{ userId: EXAMPLE_OTHER_USER_ID, bannedAt: EXAMPLE_TIME, reason: "spam" }],
      },
    },
  ],
});

const EXAMPLE_CHANNEL = EXAMPLE_GROUP_VIEW.channels[0]!;

/** 新建频道（admin 及以上）。 */
export const createGroupChannelEndpoint = defineEndpoint({
  method: "POST",
  path: `${G}/:groupId/channels`,
  request: z.strictObject({
    groupId,
    name: z.string(),
    audience: channelAudienceSchema,
    postPolicy: channelPostPolicySchema,
  }),
  response: groupChannelViewSchema,
  status: 201,
  errors,
  examples: [
    {
      name: "staff channel",
      request: {
        groupId: EXAMPLE_GROUP_ID,
        name: "staff",
        audience: "staff",
        postPolicy: "everyone",
      },
      response: {
        ...EXAMPLE_CHANNEL,
        name: "staff",
        audience: "staff",
        isDefault: false,
        lastSeq: 0,
      },
    },
  ],
});

/** 改频道名 / 受众 / 发言权（admin 及以上；默认频道不可改受众）。 */
export const updateGroupChannelEndpoint = defineEndpoint({
  method: "PATCH",
  path: `${G}/:groupId/channels/:channelId`,
  request: z.strictObject({
    groupId,
    channelId,
    name: z.exactOptional(z.string()),
    audience: z.exactOptional(channelAudienceSchema),
    postPolicy: z.exactOptional(channelPostPolicySchema),
  }),
  response: groupChannelViewSchema,
  errors,
  examples: [
    {
      name: "announcements",
      request: { groupId: EXAMPLE_GROUP_ID, channelId: EXAMPLE_CHANNEL_ID, postPolicy: "staff" },
      response: { ...EXAMPLE_CHANNEL, postPolicy: "staff" },
    },
  ],
});

/** 删除频道（admin 及以上；默认频道不可删）。 */
export const deleteGroupChannelEndpoint = defineEndpoint({
  method: "DELETE",
  path: `${G}/:groupId/channels/:channelId`,
  request: z.strictObject({ groupId, channelId }),
  response: z.object({ channelId: z.string() }),
  errors,
  examples: [
    {
      name: "deleted",
      request: { groupId: EXAMPLE_GROUP_ID, channelId: EXAMPLE_CHANNEL_ID },
      response: { channelId: EXAMPLE_CHANNEL_ID },
    },
  ],
});

/** 任免 moderator / admin（高一级才能动低一级）；`member` = 撤职。 */
export const setGroupMemberRoleEndpoint = defineEndpoint({
  method: "POST",
  path: `${G}/:groupId/members/:userId/role`,
  request: z.strictObject({
    groupId,
    userId: userIdParam,
    role: z.enum(["admin", "moderator", "member"]),
  }),
  response: z.object({ role: groupRoleSchema }),
  errors,
  examples: [
    {
      name: "promote",
      request: { groupId: EXAMPLE_GROUP_ID, userId: EXAMPLE_OTHER_USER_ID, role: "moderator" },
      response: { role: "moderator" },
    },
  ],
});

/** owner 转让（自建群）：原 owner 降为 admin。 */
export const transferGroupOwnerEndpoint = defineEndpoint({
  method: "POST",
  path: `${G}/:groupId/transfer`,
  request: z.strictObject({ groupId, userId: userIdParam }),
  response: z.object({ ownerId: z.string(), myRole: groupRoleSchema }),
  errors,
  examples: [
    {
      name: "transferred",
      request: { groupId: EXAMPLE_GROUP_ID, userId: EXAMPLE_OTHER_USER_ID },
      response: { ownerId: EXAMPLE_OTHER_USER_ID, myRole: "admin" },
    },
  ],
});

/** 解散（自建群 owner）：归档只读、退出发现，30 天后删除；回最新群视图。 */
export const dissolveGroupEndpoint = defineEndpoint({
  method: "POST",
  path: `${G}/:groupId/dissolve`,
  request: z.strictObject({ groupId }),
  response: groupViewSchema,
  errors,
  examples: [
    {
      name: "archived",
      request: { groupId: EXAMPLE_GROUP_ID },
      response: { ...EXAMPLE_GROUP_VIEW, archived: true },
    },
  ],
});
