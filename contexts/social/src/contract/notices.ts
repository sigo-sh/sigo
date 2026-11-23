import { z } from "zod";

import { defineEndpoint } from "@sigla/contract-kit";

import { APPEALS_API_BASE, SOCIAL_NOTIFICATIONS_API_BASE, timeSchema } from "./base";
import { EXAMPLE_GROUP_ID, EXAMPLE_TIME } from "./groupViews";
import { contentAppealSchema, EXAMPLE_APPEAL } from "./moderationViews";

/**
 * 用户侧申诉（ADR-0282 §5，SIGLA-2311）与 Sigla 系统通知通道（SIGLA-2329：申诉结果 / 举报结果只走这里，不挂在群里）。
 */

/** 我的申诉（壳按 `dispositionId` 与群通知对应）。 */
export const myAppealsEndpoint = defineEndpoint({
  method: "GET",
  path: APPEALS_API_BASE,
  request: z.strictObject({ limit: z.exactOptional(z.coerce.number().int().min(1).max(100)) }),
  response: z.object({ appeals: z.array(contentAppealSchema) }),
  errors: [],
  examples: [{ name: "one open", request: { limit: 20 }, response: { appeals: [EXAMPLE_APPEAL] } }],
});

const appealMessage = z.string().trim().min(1).max(1000);

/**
 * 提交申诉，两种入口二选一：群通知（`groupId` + `noticeId`，通知即身份凭证）；或直接给处置 ID（私信消息的运营处置没有
 * 群通知，SIGLA-2344）——由用例核对申诉人就是被处置者。每个处置限一次、7 天内。
 */
export const submitAppealEndpoint = defineEndpoint({
  method: "POST",
  path: APPEALS_API_BASE,
  request: z
    .strictObject({
      groupId: z.exactOptional(z.string().trim().min(1).max(128)),
      noticeId: z.exactOptional(z.string().trim().min(1).max(64)),
      dispositionId: z.exactOptional(z.string().trim().min(1).max(64)),
      message: appealMessage,
    })
    .refine(
      (value) =>
        value.dispositionId !== undefined
          ? value.groupId === undefined && value.noticeId === undefined
          : value.groupId !== undefined && value.noticeId !== undefined,
      { message: "either groupId + noticeId, or dispositionId" },
    ),
  response: z.object({ appeal: contentAppealSchema }),
  status: 201,
  errors: [
    "NOTICE_NOT_FOUND",
    "NOT_TARGET",
    "APPEAL_WINDOW_CLOSED",
    "APPEAL_EXISTS",
    "DISPOSITION_REVOKED",
  ],
  examples: [
    {
      name: "from a group notice",
      request: {
        groupId: EXAMPLE_GROUP_ID,
        noticeId: EXAMPLE_APPEAL.dispositionId,
        message: EXAMPLE_APPEAL.message,
      },
      response: { appeal: EXAMPLE_APPEAL },
    },
    {
      name: "from a disposition id",
      request: { dispositionId: EXAMPLE_APPEAL.dispositionId, message: EXAMPLE_APPEAL.message },
      response: { appeal: { ...EXAMPLE_APPEAL, groupId: null, reviewScope: "ops" } },
    },
  ],
});

export const socialSystemNotificationViewSchema = z.object({
  notificationId: z.string(),
  kind: z.enum(["appeal_result", "report_result"]),
  groupId: z.string().nullable(),
  subjectId: z.string().nullable(),
  outcome: z.string().nullable(),
  createdAt: timeSchema,
  readAt: timeSchema.nullable(),
});

/** 新 → 旧，每页 50；`unreadCount` 只在首页给。 */
export const socialSystemNotificationsEndpoint = defineEndpoint({
  method: "GET",
  path: SOCIAL_NOTIFICATIONS_API_BASE,
  request: z.strictObject({ cursor: z.exactOptional(z.string().max(128)) }),
  response: z.object({
    notifications: z.array(socialSystemNotificationViewSchema),
    nextCursor: z.string().nullable(),
    unreadCount: z.exactOptional(z.number().int()),
  }),
  errors: ["BAD_REQUEST"],
  examples: [
    {
      name: "first page",
      request: {},
      response: {
        notifications: [
          {
            notificationId: "01JD8Z7A1B2C3D4E5F6G7H8J9T",
            kind: "appeal_result",
            groupId: EXAMPLE_GROUP_ID,
            subjectId: EXAMPLE_APPEAL.appealId,
            outcome: "accepted",
            createdAt: EXAMPLE_TIME,
            readAt: null,
          },
        ],
        nextCursor: null,
        unreadCount: 1,
      },
    },
  ],
});

/** 标已读；不带 `notificationIds` = 全部标已读。 */
export const markSocialSystemNotificationsReadEndpoint = defineEndpoint({
  method: "POST",
  path: `${SOCIAL_NOTIFICATIONS_API_BASE}/read`,
  request: z.strictObject({
    notificationIds: z.exactOptional(z.array(z.string().min(1).max(64)).max(50)),
  }),
  response: z.object({ ok: z.literal(true) }),
  errors: [],
  examples: [
    { name: "all", request: {}, response: { ok: true } },
    {
      name: "some",
      request: { notificationIds: ["01JD8Z7A1B2C3D4E5F6G7H8J9T"] },
      response: { ok: true },
    },
  ],
});
