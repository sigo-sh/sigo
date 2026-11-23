import { z } from "zod";

import {
  DISPOSITION_KIND_VALUES,
  groupRoleSchema,
  REPORT_REASON_VALUES,
  REPORT_TARGET_KIND_VALUES,
  reportReasonSchema,
  reportStatusSchema,
  timeSchema,
} from "./base";
import {
  EXAMPLE_GROUP_ID,
  EXAMPLE_OTHER_USER_ID,
  EXAMPLE_TIME,
  EXAMPLE_USER_ID,
} from "./groupViews";

/** 举报证据、群举报视图（staff 视角）、处置与申诉、群治理审计的线上读模型（ADR-0282 §4 §5，SIGLA-2306 起）。全部宽进。 */

// ── 举报 / 处置 / 申诉 ──

export const reportEvidenceAttachmentSchema = z.object({
  position: z.number().int(),
  mime: z.string(),
  size: z.number(),
  width: z.number().nullable(),
  height: z.number().nullable(),
  evidenceKey: z.string().nullable(),
});

export const reportMessageEvidenceSchema = z.object({
  messageId: z.string(),
  seq: z.number().int(),
  senderId: z.string(),
  kind: z.string(),
  body: z.string().nullable(),
  cardKind: z.string().nullable(),
  cardRef: z.string().nullable(),
  cardPayloadJson: z.string().nullable(),
  replyToSeq: z.number().int().nullable(),
  createdAt: timeSchema,
  editedAt: timeSchema.nullable(),
  attachments: z.array(reportEvidenceAttachmentSchema),
  reportedAt: timeSchema,
});

export const groupReportHandledViewSchema = z.object({
  status: z.enum(["resolved", "dismissed"]),
  byUserId: z.string().nullable(),
  bySigla: z.boolean(),
  at: timeSchema,
});

/** 本群举报队列的一条（staff 视角，不含举报人身份）。 */
export const groupReportViewSchema = z.object({
  reportId: z.string(),
  targetKind: z.enum(REPORT_TARGET_KIND_VALUES),
  targetUserId: z.string().nullable(),
  targetGroupId: z.string().nullable(),
  targetChannelId: z.string().nullable(),
  targetMessageId: z.string().nullable(),
  reason: reportReasonSchema,
  detail: z.string().nullable(),
  evidence: reportMessageEvidenceSchema.nullable(),
  status: reportStatusSchema,
  createdAt: timeSchema,
  resolvedAt: timeSchema.nullable(),
  opsOnly: z.boolean(),
  reporterNumber: z.number().int(),
  handled: groupReportHandledViewSchema.nullable(),
  siglaReviewing: z.boolean(),
});

export const contentDispositionSchema = z.object({
  dispositionId: z.string(),
  reportId: z.string().nullable(),
  source: z.enum(["operator", "group_staff", "system"]),
  reviewScope: z.enum(["ops", "group"]),
  kind: z.enum(DISPOSITION_KIND_VALUES),
  targetUserId: z.string().nullable(),
  targetGroupId: z.string().nullable(),
  targetChannelId: z.string().nullable(),
  targetSeq: z.number().int().nullable(),
  targetMessageId: z.string().nullable(),
  actorId: z.string(),
  actorRole: z.string().nullable(),
  reason: z.enum([...REPORT_REASON_VALUES, "automod", "social_suspension"]),
  detail: z.string().nullable(),
  expiresAt: timeSchema.nullable(),
  evidenceJson: z.string().nullable(),
  appealable: z.boolean(),
  createdAt: timeSchema,
  revokedAt: timeSchema.nullable(),
  revokedBy: z.string().nullable(),
  falsePositive: z.boolean(),
});

export const contentAppealSchema = z.object({
  appealId: z.string(),
  dispositionId: z.string(),
  appellantId: z.string(),
  reviewScope: z.enum(["ops", "group"]),
  groupId: z.string().nullable(),
  originalActorId: z.string(),
  status: z.enum(["open", "accepted", "rejected"]),
  message: z.string(),
  reviewerId: z.string().nullable(),
  decisionReason: z.string().nullable(),
  createdAt: timeSchema,
  decidedAt: timeSchema.nullable(),
  slaDueAt: timeSchema,
  misjudged: z.boolean(),
});

export const groupAppealReviewViewSchema = z.object({
  ...contentAppealSchema.shape,
  disposition: contentDispositionSchema,
  reconsider: z.exactOptional(z.boolean()),
});

export const EXAMPLE_APPEAL = {
  appealId: "01JD8Z7A1B2C3D4E5F6G7H8J9M",
  dispositionId: "01JD8Z7A1B2C3D4E5F6G7H8J9N",
  appellantId: EXAMPLE_USER_ID,
  reviewScope: "group",
  groupId: EXAMPLE_GROUP_ID,
  originalActorId: EXAMPLE_OTHER_USER_ID,
  status: "open",
  message: "This was a joke between friends.",
  reviewerId: null,
  decisionReason: null,
  createdAt: EXAMPLE_TIME,
  decidedAt: null,
  slaDueAt: "2026-11-23T08:00:00.000Z",
  misjudged: false,
} as const;

export const EXAMPLE_DISPOSITION = {
  dispositionId: "01JD8Z7A1B2C3D4E5F6G7H8J9N",
  reportId: null,
  source: "group_staff",
  reviewScope: "group",
  kind: "member_timeout",
  targetUserId: EXAMPLE_USER_ID,
  targetGroupId: EXAMPLE_GROUP_ID,
  targetChannelId: null,
  targetSeq: null,
  targetMessageId: null,
  actorId: EXAMPLE_OTHER_USER_ID,
  actorRole: "moderator",
  reason: "spam",
  detail: null,
  expiresAt: "2026-11-20T09:00:00.000Z",
  evidenceJson: null,
  appealable: true,
  createdAt: EXAMPLE_TIME,
  revokedAt: null,
  revokedBy: null,
  falsePositive: false,
} as const;

/** 群治理审计的一条（moderator 及以上；运营动作的结构化改动 `change` 形状随动作而变，原样透传）。 */
export const groupGovernanceAuditViewSchema = z.object({
  auditId: z.string(),
  action: z.string(),
  actorId: z.string(),
  actorKind: z.enum(["member", "operator", "system"]),
  actorRole: groupRoleSchema.nullable(),
  operatorId: z.string().nullable(),
  via: z.enum(["console", "persona"]).nullable(),
  targetUserId: z.string().nullable(),
  channelId: z.string().nullable(),
  seq: z.number().int().nullable(),
  messageId: z.string().nullable(),
  reason: z.string(),
  detail: z.string().nullable(),
  expiresAt: timeSchema.nullable(),
  messageSnapshotJson: z.string().nullable(),
  change: z.unknown(),
  createdAt: timeSchema,
});
