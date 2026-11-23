import { z } from "zod";

import { defineEndpoint } from "@sigla/contract-kit";

import { GROUPS_API_BASE, idParam, reportReasonSchema, userIdParam } from "./base";
import { reportReceiptSchema } from "./dm";
import { groupEndpointParts } from "./groupEndpoints";
import {
  EXAMPLE_CHANNEL_ID,
  EXAMPLE_GROUP_ID,
  EXAMPLE_GROUP_MESSAGE,
  EXAMPLE_OTHER_USER_ID,
  EXAMPLE_TIME,
  EXAMPLE_USER_ID,
  groupMessageViewSchema,
  groupModerationSettingsViewSchema,
  groupNoticeViewSchema,
} from "./groupViews";
import {
  contentAppealSchema,
  EXAMPLE_APPEAL,
  EXAMPLE_DISPOSITION,
  groupAppealReviewViewSchema,
  groupGovernanceAuditViewSchema,
  groupReportViewSchema,
} from "./moderationViews";

/** 群举报与申诉复核、审核设置与处置（SIGLA-2303 起），挂在 `/api/social/v1/groups`。 */

const { errors, groupId, channelId, pathSeq, listLimit } = groupEndpointParts;
const G = GROUPS_API_BASE;

// ── 举报 / 申诉复核 ──

const reportBody = {
  reason: reportReasonSchema,
  detail: z.exactOptional(z.string().min(1).max(500)),
};

const EXAMPLE_RECEIPT = {
  reportId: "01JD8Z7A1B2C3D4E5F6G7H8J9K",
  status: "open",
  duplicate: false,
} as const;

/** 举报一条群消息（群 DO 冻结证据；新举报与重复举报都回 201，重复的 `duplicate = true`）。 */
export const reportGroupMessageEndpoint = defineEndpoint({
  method: "POST",
  path: `${G}/:groupId/channels/:channelId/messages/:seq/report`,
  request: z.strictObject({ groupId, channelId, seq: pathSeq, ...reportBody }),
  response: reportReceiptSchema,
  status: 201,
  errors,
  examples: [
    {
      name: "spam",
      request: {
        groupId: EXAMPLE_GROUP_ID,
        channelId: EXAMPLE_CHANNEL_ID,
        seq: 42,
        reason: "spam",
      },
      response: EXAMPLE_RECEIPT,
    },
  ],
});

/** 举报群内一个用户（带群上下文，自建群 staff 能在本群面板处理）。 */
export const reportGroupUserEndpoint = defineEndpoint({
  method: "POST",
  path: `${G}/:groupId/users/:userId/report`,
  request: z.strictObject({ groupId, userId: userIdParam, ...reportBody }),
  response: reportReceiptSchema,
  status: 201,
  errors,
  examples: [
    {
      name: "harassment",
      request: { groupId: EXAMPLE_GROUP_ID, userId: EXAMPLE_OTHER_USER_ID, reason: "harassment" },
      response: EXAMPLE_RECEIPT,
    },
  ],
});

/** 举报一个群（只到运营队列）。 */
export const reportGroupEndpoint = defineEndpoint({
  method: "POST",
  path: `${G}/:groupId/report`,
  request: z.strictObject({ groupId, ...reportBody }),
  response: reportReceiptSchema,
  status: 201,
  errors,
  examples: [
    {
      name: "impersonation",
      request: { groupId: EXAMPLE_GROUP_ID, reason: "impersonation", detail: "fake Sigla support" },
      response: EXAMPLE_RECEIPT,
    },
  ],
});

const EXAMPLE_REPORT_VIEW = {
  reportId: "01JD8Z7A1B2C3D4E5F6G7H8J9K",
  targetKind: "group_message",
  targetUserId: EXAMPLE_OTHER_USER_ID,
  targetGroupId: EXAMPLE_GROUP_ID,
  targetChannelId: EXAMPLE_CHANNEL_ID,
  targetMessageId: EXAMPLE_GROUP_MESSAGE.id,
  reason: "spam",
  detail: null,
  evidence: null,
  status: "open",
  createdAt: EXAMPLE_TIME,
  resolvedAt: null,
  opsOnly: false,
  reporterNumber: 1,
  handled: null,
  siglaReviewing: false,
} as const;

/** 本群举报队列（moderator 及以上）。 */
export const groupReportsEndpoint = defineEndpoint({
  method: "GET",
  path: `${G}/:groupId/reports`,
  request: z.strictObject({
    groupId,
    status: z.exactOptional(z.enum(["open", "handled", "resolved", "dismissed"])),
    limit: listLimit,
  }),
  response: z.object({ reports: z.array(groupReportViewSchema) }),
  errors,
  examples: [
    {
      name: "open queue",
      request: { groupId: EXAMPLE_GROUP_ID, status: "open", limit: 50 },
      response: { reports: [EXAMPLE_REPORT_VIEW] },
    },
  ],
});

/** 处置本群举报（moderator 及以上）。 */
export const resolveGroupReportEndpoint = defineEndpoint({
  method: "POST",
  path: `${G}/:groupId/reports/:reportId`,
  request: z.strictObject({
    groupId,
    reportId: idParam,
    status: z.enum(["resolved", "dismissed"]),
  }),
  response: z.object({ report: groupReportViewSchema }),
  errors,
  examples: [
    {
      name: "resolved",
      request: {
        groupId: EXAMPLE_GROUP_ID,
        reportId: EXAMPLE_REPORT_VIEW.reportId,
        status: "resolved",
      },
      response: {
        report: {
          ...EXAMPLE_REPORT_VIEW,
          status: "resolved",
          resolvedAt: EXAMPLE_TIME,
          handled: {
            status: "resolved",
            byUserId: EXAMPLE_USER_ID,
            bySigla: false,
            at: EXAMPLE_TIME,
          },
        },
      },
    },
  ],
});

/** 自建群 admin 的申诉队列（只列本群 staff 处置、scope = group 的申诉）。 */
export const groupAppealsEndpoint = defineEndpoint({
  method: "GET",
  path: `${G}/:groupId/appeals`,
  request: z.strictObject({
    groupId,
    status: z.exactOptional(z.enum(["open", "accepted", "rejected"])),
    limit: listLimit,
  }),
  response: z.object({ appeals: z.array(groupAppealReviewViewSchema) }),
  errors,
  examples: [
    {
      name: "one open",
      request: { groupId: EXAMPLE_GROUP_ID },
      response: {
        appeals: [{ ...EXAMPLE_APPEAL, disposition: EXAMPLE_DISPOSITION, reconsider: false }],
      },
    },
  ],
});

/** 自建群 admin 复核本群 staff 处置的申诉（不能是原处置人）。 */
export const decideGroupAppealEndpoint = defineEndpoint({
  method: "POST",
  path: `${G}/:groupId/appeals/:appealId`,
  request: z.strictObject({
    groupId,
    appealId: idParam,
    decision: z.enum(["accepted", "rejected"]),
    reason: z.string().trim().min(1).max(500),
  }),
  response: z.object({ appeal: contentAppealSchema, revoked: z.boolean() }),
  errors,
  examples: [
    {
      name: "accepted, disposition revoked",
      request: {
        groupId: EXAMPLE_GROUP_ID,
        appealId: EXAMPLE_APPEAL.appealId,
        decision: "accepted",
        reason: "Context shows it was a joke.",
      },
      response: {
        appeal: {
          ...EXAMPLE_APPEAL,
          status: "accepted",
          reviewerId: EXAMPLE_USER_ID,
          decisionReason: "Context shows it was a joke.",
          decidedAt: EXAMPLE_TIME,
        },
        revoked: true,
      },
    },
  ],
});

// ── 审核设置与处置 ──

const EXAMPLE_MODERATION: z.input<typeof groupModerationSettingsViewSchema> = {
  linkHosts: ["sigla.pro"],
  blockedTerms: ["rug*"],
  raidModeUntil: null,
};

/** 群审核设置快照（白名单追加项 / 群屏蔽词 / 防突袭到期）。 */
export const groupModerationSettingsEndpoint = defineEndpoint({
  method: "GET",
  path: `${G}/:groupId/moderation`,
  request: z.strictObject({ groupId }),
  response: groupModerationSettingsViewSchema,
  errors,
  examples: [
    { name: "settings", request: { groupId: EXAMPLE_GROUP_ID }, response: EXAMPLE_MODERATION },
  ],
});

/** 开 / 关防突袭（moderator 及以上）；省略时长 = 群配置默认（30 分钟）。 */
export const setGroupRaidModeEndpoint = defineEndpoint({
  method: "POST",
  path: `${G}/:groupId/moderation/raid`,
  request: z.strictObject({
    groupId,
    active: z.boolean(),
    durationSeconds: z.exactOptional(
      z
        .number()
        .int()
        .min(60)
        .max(7 * 24 * 60 * 60),
    ),
  }),
  response: groupModerationSettingsViewSchema,
  errors,
  examples: [
    {
      name: "raid on",
      request: { groupId: EXAMPLE_GROUP_ID, active: true },
      response: { ...EXAMPLE_MODERATION, raidModeUntil: "2026-11-20T08:30:00.000Z" },
    },
  ],
});

/** 追加群白名单域名（admin 及以上；≤ 100 条）。 */
export const appendGroupLinkHostEndpoint = defineEndpoint({
  method: "POST",
  path: `${G}/:groupId/moderation/link-hosts`,
  request: z.strictObject({ groupId, host: z.string().min(1).max(253) }),
  response: groupModerationSettingsViewSchema,
  errors,
  examples: [
    {
      name: "append",
      request: { groupId: EXAMPLE_GROUP_ID, host: "sigla.pro" },
      response: EXAMPLE_MODERATION,
    },
  ],
});

/** 移除一条群白名单域名（admin 及以上，幂等）。 */
export const removeGroupLinkHostEndpoint = defineEndpoint({
  method: "DELETE",
  path: `${G}/:groupId/moderation/link-hosts/:host`,
  request: z.strictObject({ groupId, host: z.string().min(1).max(253) }),
  response: groupModerationSettingsViewSchema,
  errors,
  examples: [
    {
      name: "remove",
      request: { groupId: EXAMPLE_GROUP_ID, host: "sigla.pro" },
      response: { ...EXAMPLE_MODERATION, linkHosts: [] },
    },
  ],
});

/** 整份替换群屏蔽词（admin 及以上）。 */
export const replaceGroupBlockedTermsEndpoint = defineEndpoint({
  method: "PUT",
  path: `${G}/:groupId/moderation/blocked-terms`,
  request: z.strictObject({ groupId, terms: z.array(z.string()) }),
  response: groupModerationSettingsViewSchema,
  errors,
  examples: [
    {
      name: "replace",
      request: { groupId: EXAMPLE_GROUP_ID, terms: ["rug*"] },
      response: EXAMPLE_MODERATION,
    },
  ],
});

/** 处置原因（举报原因 + AutoMod）。 */
const moderationReason = z.enum([
  "spam",
  "harassment",
  "scam",
  "illegal",
  "impersonation",
  "other",
  "automod",
]);
const moderationDetail = z.exactOptional(z.string().max(500));

/** 删消息 / 标待审 / 解除待审（moderator 及以上，且严格高于作者）；已归档抹除时 `message = null`。 */
export const moderateGroupMessageEndpoint = defineEndpoint({
  method: "POST",
  path: `${G}/:groupId/moderation/messages/:channelId/:seq`,
  request: z.strictObject({
    groupId,
    channelId,
    seq: pathSeq,
    action: z.enum(["remove", "hold", "release"]),
    reason: moderationReason,
    detail: moderationDetail,
  }),
  response: z.object({ message: groupMessageViewSchema.nullable() }),
  errors,
  examples: [
    {
      name: "hold",
      request: {
        groupId: EXAMPLE_GROUP_ID,
        channelId: EXAMPLE_CHANNEL_ID,
        seq: 42,
        action: "hold",
        reason: "scam",
      },
      response: { message: { ...EXAMPLE_GROUP_MESSAGE, moderation: "held" } },
    },
  ],
});

/** 禁言 / 解除禁言 / 移出 / 封禁 / 解封；回被处置者收到的通知（解封 / 自我处置为 null）。 */
export const moderateGroupMemberEndpoint = defineEndpoint({
  method: "POST",
  path: `${G}/:groupId/moderation/members/:userId`,
  request: z.strictObject({
    groupId,
    userId: userIdParam,
    action: z.enum(["timeout", "untimeout", "kick", "ban", "unban"]),
    reason: moderationReason,
    detail: moderationDetail,
    /** 禁言秒数：60 – 角色上限（moderator 7 天、admin / owner 28 天）。 */
    durationSeconds: z.exactOptional(
      z
        .number()
        .int()
        .min(60)
        .max(28 * 24 * 60 * 60),
    ),
  }),
  response: z.object({ notice: groupNoticeViewSchema.nullable() }),
  errors,
  examples: [
    {
      name: "timeout 1h",
      request: {
        groupId: EXAMPLE_GROUP_ID,
        userId: EXAMPLE_OTHER_USER_ID,
        action: "timeout",
        reason: "spam",
        durationSeconds: 3600,
      },
      response: {
        notice: {
          noticeId: "01JD8Z7A1B2C3D4E5F6G7H8J9N",
          kind: "timeout",
          reason: "spam",
          expiresAt: "2026-11-20T09:00:00.000Z",
          appealable: true,
          appealDeadline: "2026-11-27T08:00:00.000Z",
          appealStatus: "available",
          channelId: null,
          seq: null,
          createdAt: EXAMPLE_TIME,
        },
      },
    },
  ],
});

/** 慢速模式（moderator 及以上）：回生效后的秒数。 */
export const setGroupSlowModeEndpoint = defineEndpoint({
  method: "PUT",
  path: `${G}/:groupId/moderation/channels/:channelId/slow-mode`,
  request: z.strictObject({ groupId, channelId, seconds: z.number().int().min(0) }),
  response: z.object({ seconds: z.number().int() }),
  errors,
  examples: [
    {
      name: "30 seconds",
      request: { groupId: EXAMPLE_GROUP_ID, channelId: EXAMPLE_CHANNEL_ID, seconds: 30 },
      response: { seconds: 30 },
    },
  ],
});

/** 群治理审计（moderator 及以上；非 staff 回 403，不泄露内容）。 */
export const groupModerationAuditEndpoint = defineEndpoint({
  method: "GET",
  path: `${G}/:groupId/moderation/audit`,
  request: z.strictObject({ groupId, limit: listLimit }),
  response: z.object({ audit: z.array(groupGovernanceAuditViewSchema) }),
  errors,
  examples: [
    {
      name: "one timeout",
      request: { groupId: EXAMPLE_GROUP_ID, limit: 50 },
      response: {
        audit: [
          {
            auditId: "01JD8Z7A1B2C3D4E5F6G7H8J9S",
            action: "member_timeout",
            actorId: EXAMPLE_USER_ID,
            actorKind: "member",
            actorRole: "moderator",
            operatorId: null,
            via: null,
            targetUserId: EXAMPLE_OTHER_USER_ID,
            channelId: null,
            seq: null,
            messageId: null,
            reason: "spam",
            detail: null,
            expiresAt: "2026-11-20T09:00:00.000Z",
            messageSnapshotJson: null,
            change: null,
            createdAt: EXAMPLE_TIME,
          },
        ],
      },
    },
  ],
});
