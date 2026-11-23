import { z } from "zod";

import {
  CARD_KIND_VALUES,
  channelAudienceSchema,
  channelPostPolicySchema,
  DM_IMAGE_MIME_VALUES,
  groupOriginSchema,
  groupRoleSchema,
  groupVisibilitySchema,
  timeSchema,
} from "./base";
import { dmCardSchema } from "./card";

/**
 * 群聊（ADR-0279 / ADR-0282，SIGLA-2289 起）服务端下发的读模型：消息、置顶、频道、群视图、处置通知、举报 / 申诉。
 * 全部宽进（客户端剥掉不认识的字段）；后加的字段一律 `exactOptional`（旧服务端缺省，壳按注释里的默认值容忍）。
 */

export const EXAMPLE_GROUP_ID = "01JD8Z6Q4M2N7P9R3S5T7V9X1Y";
export const EXAMPLE_CHANNEL_ID = "01JD8Z6Q4M2N7P9R3S5T7V9X2Z";
export const EXAMPLE_USER_ID = "7a2e4b1c-9d3f-4e5a-8b6c-1d2e3f4a5b6c";
export const EXAMPLE_OTHER_USER_ID = "0f8e2d6a-3b1c-4e5f-9a7b-2c4d6e8f0a1b";
export const EXAMPLE_TIME = "2026-11-20T08:00:00.000Z";

// ── 消息 ──

export const groupReactionViewSchema = z.object({
  emoji: z.string(),
  userIds: z.array(z.string()),
});

/** 引用回复引到的那一条：发送时写死的快照，原消息删后 `deleted = true`。 */
export const groupReplyRefSchema = z.object({
  seq: z.number().int(),
  senderId: z.string(),
  body: z.string().nullable(),
  deleted: z.boolean(),
});

/** 结构化提及（SIGLA-2293）：UTF-16 下标左闭右开。 */
export const groupMentionEntitySchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("user"),
    start: z.number().int(),
    end: z.number().int(),
    userId: z.string(),
  }),
  z.object({ kind: z.literal("all"), start: z.number().int(), end: z.number().int() }),
]);

/** 服务端从正文抽出的外链（SIGLA-2303）。 */
export const groupLinkEntitySchema = z.object({
  start: z.number().int(),
  end: z.number().int(),
  href: z.string(),
});

/** 币种标签（SIG-251）：正文里 `$BTC` 的一段，服务端只校验语法。 */
export const groupCashtagEntitySchema = z.object({
  kind: z.literal("cashtag"),
  start: z.number().int(),
  end: z.number().int(),
  symbol: z.string(),
});

/** 一条消息上的一张图（不含对象 key）；`url` = 签名读路径，null = 走会话读。 */
export const groupAttachmentViewSchema = z.object({
  position: z.number().int(),
  mime: z.enum(DM_IMAGE_MIME_VALUES),
  size: z.number(),
  width: z.number().nullable(),
  height: z.number().nullable(),
  url: z.string().nullable(),
});

/** 一条群消息（群 DO `group_messages` 行的投影）。 */
export const groupMessageViewSchema = z.object({
  id: z.string(),
  channelId: z.string(),
  seq: z.number().int(),
  senderId: z.string(),
  senderRole: z.exactOptional(groupRoleSchema.nullable()),
  kind: z.enum(["text", "card", "system"]),
  systemKind: z.exactOptional(z.enum(["rules", "raid"])),
  body: z.string().nullable(),
  createdAt: timeSchema,
  editedAt: timeSchema.nullable(),
  deletedAt: timeSchema.nullable(),
  moderation: z.exactOptional(z.enum(["visible", "held", "removed"])),
  replyTo: groupReplyRefSchema.nullable(),
  reactions: z.array(groupReactionViewSchema),
  mentions: z.array(groupMentionEntitySchema),
  cashtags: z.exactOptional(z.array(groupCashtagEntitySchema)),
  links: z.exactOptional(z.array(groupLinkEntitySchema)),
  attachments: z.array(groupAttachmentViewSchema),
  card: dmCardSchema.nullable(),
  cardKind: z.enum(CARD_KIND_VALUES).nullable(),
});

/** 置顶的一条（消息快照，原消息删 / 归档后照常显示）。 */
export const groupPinViewSchema = z.object({
  seq: z.number().int(),
  messageId: z.string(),
  senderId: z.string(),
  body: z.string().nullable(),
  messageCreatedAt: timeSchema,
  pinnedAt: timeSchema,
  archived: z.exactOptional(z.boolean()),
  deleted: z.exactOptional(z.boolean()),
  imageCount: z.exactOptional(z.number().int()),
});

export const EXAMPLE_GROUP_MESSAGE: z.input<typeof groupMessageViewSchema> = {
  id: "01JD8Z6Q4M2N7P9R3S5T7V9X3A",
  channelId: EXAMPLE_CHANNEL_ID,
  seq: 42,
  senderId: EXAMPLE_USER_ID,
  senderRole: "member",
  kind: "text",
  body: "@kai $BTC see sigla.pro",
  createdAt: EXAMPLE_TIME,
  editedAt: null,
  deletedAt: null,
  moderation: "visible",
  replyTo: { seq: 40, senderId: EXAMPLE_OTHER_USER_ID, body: "who is up", deleted: false },
  reactions: [{ emoji: "🔥", userIds: [EXAMPLE_OTHER_USER_ID] }],
  mentions: [{ kind: "user", start: 0, end: 4, userId: EXAMPLE_OTHER_USER_ID }],
  cashtags: [{ kind: "cashtag", start: 5, end: 9, symbol: "BTC" }],
  links: [{ start: 14, end: 23, href: "https://sigla.pro/" }],
  attachments: [
    { position: 0, mime: "image/webp", size: 20480, width: 1080, height: 720, url: null },
  ],
  card: null,
  cardKind: null,
};

export const EXAMPLE_GROUP_PIN = {
  seq: 42,
  messageId: "01JD8Z6Q4M2N7P9R3S5T7V9X3A",
  senderId: EXAMPLE_USER_ID,
  body: "gm",
  messageCreatedAt: EXAMPLE_TIME,
  pinnedAt: EXAMPLE_TIME,
  archived: false,
  deleted: false,
  imageCount: 0,
} as const;

// ── 群视图 ──

export const groupChannelViewSchema = z.object({
  channelId: z.string(),
  name: z.string(),
  audience: channelAudienceSchema,
  postPolicy: channelPostPolicySchema,
  isDefault: z.boolean(),
  lastSeq: z.number().int(),
  slowModeSeconds: z.exactOptional(z.number().int()),
});

export const GROUP_NOTICE_APPEAL_STATUS_VALUES = [
  "available",
  "expired",
  "unavailable",
  "open",
  "accepted",
  "rejected",
] as const;

/** 一条处置通知（ADR-0282 §4）：原因、期限与能不能申诉。 */
export const groupNoticeViewSchema = z.object({
  noticeId: z.string(),
  kind: z.enum(["message_removed", "message_held", "timeout", "kick", "ban", "social_suspended"]),
  reason: z.string(),
  expiresAt: timeSchema.nullable(),
  appealable: z.boolean(),
  appealDeadline: z.exactOptional(timeSchema.nullable()),
  appealStatus: z.exactOptional(z.enum(GROUP_NOTICE_APPEAL_STATUS_VALUES)),
  channelId: z.string().nullable(),
  seq: z.number().int().nullable(),
  createdAt: timeSchema,
});

export const groupJoinRateSnapshotSchema = z.object({
  joinsLastMinute: z.number().int(),
  joinsPriorHour: z.number().int(),
});

export const groupRaidViewSchema = z.object({
  until: timeSchema,
  auto: groupJoinRateSnapshotSchema.nullable(),
});

/** `GET …/groups/:groupId`：群资料 + 我的角色 + 我能看到的频道。 */
export const groupViewSchema = z.object({
  groupId: z.string(),
  name: z.string(),
  description: z.exactOptional(z.string().nullable()),
  iconUrl: z.exactOptional(z.string().nullable()),
  origin: groupOriginSchema,
  visibility: groupVisibilitySchema,
  memberCount: z.number().int(),
  archived: z.boolean(),
  official: z.boolean(),
  scam: z.exactOptional(z.boolean()),
  impersonation: z.exactOptional(z.boolean()),
  rules: z.string().nullable(),
  myRole: groupRoleSchema.nullable(),
  canMentionAll: z.exactOptional(z.boolean()),
  canModerate: z.exactOptional(z.boolean()),
  timedOutUntil: z.exactOptional(timeSchema.nullable()),
  boundMarkets: z.exactOptional(z.array(z.string())),
  termsAccepted: z.exactOptional(z.boolean()),
  banned: z.boolean(),
  channels: z.array(groupChannelViewSchema),
  approvalRequired: z.exactOptional(z.boolean()),
  notices: z.exactOptional(z.array(groupNoticeViewSchema)),
  movedToGroupId: z.exactOptional(z.string().nullable()),
  movedToName: z.exactOptional(z.string().nullable()),
  socialSuspended: z.exactOptional(z.boolean()),
  raid: z.exactOptional(groupRaidViewSchema.nullable()),
});

export const EXAMPLE_GROUP_VIEW: z.input<typeof groupViewSchema> = {
  groupId: EXAMPLE_GROUP_ID,
  name: "Sigla Traders",
  description: "BTC traders",
  iconUrl: null,
  origin: "user",
  visibility: "public",
  memberCount: 12,
  archived: false,
  official: false,
  scam: false,
  impersonation: false,
  rules: null,
  myRole: "owner",
  canMentionAll: true,
  canModerate: true,
  timedOutUntil: null,
  boundMarkets: [],
  termsAccepted: true,
  banned: false,
  channels: [
    {
      channelId: EXAMPLE_CHANNEL_ID,
      name: "general",
      audience: "members",
      postPolicy: "everyone",
      isDefault: true,
      lastSeq: 42,
      slowModeSeconds: 0,
    },
  ],
  approvalRequired: false,
  notices: [],
  movedToGroupId: null,
  movedToName: null,
  socialSuspended: false,
  raid: null,
};

export const groupMemberViewSchema = z.object({
  userId: z.string(),
  role: groupRoleSchema,
  joinedAt: timeSchema,
  timedOutUntil: z.exactOptional(timeSchema.nullable()),
  username: z.exactOptional(z.string()),
});

export const groupBanViewSchema = z.object({
  userId: z.string(),
  bannedAt: timeSchema,
  reason: z.string().nullable(),
});

export const groupModerationSettingsViewSchema = z.object({
  linkHosts: z.array(z.string()),
  blockedTerms: z.array(z.string()),
  raidModeUntil: timeSchema.nullable(),
});

// ── 邀请 ──

export const groupInviteLinkViewSchema = z.object({
  token: z.string(),
  createdBy: z.string(),
  createdAt: timeSchema,
  expiresAt: timeSchema.nullable(),
  maxUses: z.number().int().nullable(),
  uses: z.number().int(),
  revokedAt: timeSchema.nullable(),
  active: z.boolean(),
});

export const groupPersonCardSchema = z.object({
  username: z.string().nullable(),
  displayName: z.string().nullable(),
});

export const groupJoinRequestViewSchema = z.object({
  requestId: z.string(),
  userId: z.string(),
  createdAt: timeSchema,
  status: z.enum(["pending", "approved", "rejected"]),
  linkCreatedBy: z.exactOptional(z.string().nullable()),
  applicant: z.exactOptional(groupPersonCardSchema),
});

export const groupInvitationViewSchema = z.object({
  invitationId: z.string(),
  inviterId: z.string(),
  inviteeId: z.string(),
  createdAt: timeSchema,
  expiresAt: timeSchema.nullable(),
  status: z.enum(["pending", "accepted", "declined", "revoked"]),
});

// ── 发现 / 市场群 ──

export const groupDiscoveryEntrySchema = z.object({
  groupId: z.string(),
  name: z.string(),
  origin: groupOriginSchema,
  official: z.boolean(),
  memberCount: z.number().int(),
  messages24h: z.number().int(),
  lastActiveAt: timeSchema,
  joined: z.boolean(),
  groupKey: z.exactOptional(z.string().nullable()),
});

export const EXAMPLE_DISCOVERY_ENTRY = {
  groupId: EXAMPLE_GROUP_ID,
  name: "BTC",
  origin: "asset",
  official: true,
  memberCount: 1200,
  messages24h: 340,
  lastActiveAt: EXAMPLE_TIME,
  joined: false,
  groupKey: "asset:BTC",
} as const;

export const marketGroupStateSchema = z.enum(["virtual", "active", "archived", "none"]);

export const marketGroupPreviewMessageSchema = z.object({
  seq: z.number().int(),
  senderId: z.string(),
  role: groupRoleSchema.nullable(),
  body: z.string().nullable(),
  hasImage: z.boolean(),
  at: timeSchema,
});

export const marketGroupResponseSchema = z.object({
  state: marketGroupStateSchema,
  groupId: z.string().nullable(),
  name: z.string().nullable(),
  origin: z.enum(["asset", "outcome"]).nullable(),
  official: z.boolean(),
  memberCount: z.number().int(),
  onlineCount: z.exactOptional(z.number().int()),
  messages: z.exactOptional(z.array(marketGroupPreviewMessageSchema)),
  headSeq: z.exactOptional(z.number().int()),
});

export const marketGroupSummarySchema = z.object({
  market: z.string(),
  state: marketGroupStateSchema,
  groupId: z.string().nullable(),
  name: z.string().nullable(),
  origin: z.enum(["asset", "outcome"]).nullable(),
  official: z.boolean(),
  memberCount: z.number().int(),
  onlineCount: z.number().int(),
});
