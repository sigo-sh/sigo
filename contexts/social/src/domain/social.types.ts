// 社交领域的封闭枚举与 ID 类型（ADR-0235）。这些集合在 SOCIAL_DB / SocialDirectConversation DO 里用 CHECK 守，
// 两处必须逐字一致（`channelSchema.test.ts` 对 DO schema 守一份）；会增长的集合（活动通知种类）走参照表，不在此列。

/** 用户 ID：USER_DB `users.user_id`，跨库引用、无外键（ADR-0235 决策 1）。 */
export type UserId = string;
/** 群 / 频道 / 活动通知 / 举报的 ID 一律 ULID（kernel `newUlid()`，ADR-0235 决策 10）。 */
export type GroupId = string;
export type ChannelId = string;

/** 固定四级角色梯子（ADR-0278 §5），排序与权限见 `domain/group/groupRoles`。 */
export const GROUP_ROLES = ["owner", "admin", "moderator", "member"] as const;
export type GroupRole = (typeof GROUP_ROLES)[number];

/** 群的来源（ADR-0278 §2）：token 自动群 / outcome 自动群 / 用户自建。 */
export const GROUP_ORIGINS = ["asset", "outcome", "user"] as const;
export type GroupOrigin = (typeof GROUP_ORIGINS)[number];

/** 频道受众（ADR-0278 §6）：全体成员（公开群还含访客）/ 仅 moderator 及以上。 */
export const CHANNEL_AUDIENCES = ["members", "staff"] as const;
export type ChannelAudience = (typeof CHANNEL_AUDIENCES)[number];

/** 频道发言权（ADR-0278 §6）：所有成员 / 仅 moderator 及以上（公告频道）。 */
export const CHANNEL_POST_POLICIES = ["everyone", "staff"] as const;
export type ChannelPostPolicy = (typeof CHANNEL_POST_POLICIES)[number];

export const GROUP_VISIBILITIES = ["public", "private"] as const;
export type GroupVisibility = (typeof GROUP_VISIBILITIES)[number];

export const GROUP_JOIN_POLICIES = ["open", "approval", "invite"] as const;
export type GroupJoinPolicy = (typeof GROUP_JOIN_POLICIES)[number];

/** 群级通知偏好；频道级多一个 `inherit`（跟随群）。 */
export const GROUP_NOTIFY_LEVELS = ["all", "mentions", "none"] as const;
export type GroupNotifyLevel = (typeof GROUP_NOTIFY_LEVELS)[number];
export const CHANNEL_NOTIFY_LEVELS = ["inherit", ...GROUP_NOTIFY_LEVELS] as const;
export type ChannelNotifyLevel = (typeof CHANNEL_NOTIFY_LEVELS)[number];

export const JOIN_REQUEST_STATUSES = ["pending", "approved", "rejected"] as const;
export type JoinRequestStatus = (typeof JOIN_REQUEST_STATUSES)[number];

export const GROUP_AUDIT_ACTIONS = [
  "kick",
  "ban",
  "unban",
  "role_change",
  "delete_message",
  "pin",
  "unpin",
  "archive_channel",
  "archive_group",
  "transfer_owner",
] as const;
export type GroupAuditAction = (typeof GROUP_AUDIT_ACTIONS)[number];

/** 私信 = `group_id` 为空的频道（ADR-0235 决策 3）。 */
export const CHANNEL_KINDS = ["dm", "group"] as const;
export type ChannelKind = (typeof CHANNEL_KINDS)[number];

export const CHANNEL_ACCESS = ["public", "private"] as const;
export type ChannelAccess = (typeof CHANNEL_ACCESS)[number];

export const BADGES = ["none", "verified", "official"] as const;
export type Badge = (typeof BADGES)[number];

export const ICON_KINDS = ["preset", "upload"] as const;
export type IconKind = (typeof ICON_KINDS)[number];

/** 消息发送者只认真人；Bot 产出靠 `card` 分享（ADR-0235 决策 4）。 */
export const MESSAGE_KINDS = ["text", "card", "system"] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];

/** `strategy` 的 `card_ref` = 已发布快照 ID，不直读任何 StrategyOwner DO（ADR-0235 决策 12）。 */
export const CARD_KINDS = ["position", "order", "bot_run", "strategy", "market"] as const;
export type CardKind = (typeof CARD_KINDS)[number];

export const ATTACHMENT_KINDS = ["image", "file"] as const;
export type AttachmentKind = (typeof ATTACHMENT_KINDS)[number];

export const REPORT_TARGET_KINDS = ["dm_message", "group_message", "user", "group"] as const;
export type ReportTargetKind = (typeof REPORT_TARGET_KINDS)[number];

export const REPORT_REASONS = [
  "spam",
  "harassment",
  "scam",
  "illegal",
  "impersonation",
  "other",
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

/** 需要运营复核的原因（ADR-0282 §5）：自建群 staff 的处理不关单，运营优先队列复核。 */
export const REPORT_PRIORITY_REASONS = ["scam", "impersonation", "illegal"] as const;
export type ReportPriorityReason = (typeof REPORT_PRIORITY_REASONS)[number];

export const REPORT_STATUSES = ["open", "resolved", "dismissed"] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

/** 每人每天举报上限（ADR-0282 §5）。 */
export const REPORT_DAILY_LIMIT = 20;

export function isReportReason(value: unknown): value is ReportReason {
  return typeof value === "string" && (REPORT_REASONS as readonly string[]).includes(value);
}

/**
 * 活动通知种类的**初始登记**（SOCIAL_DB `social_notification_kinds` 种子）。集合会增长：
 * 新种类 = 一条 INSERT 迁移 + 在这里追加，库里未登记的种类被外键拒绝。
 */
export const SOCIAL_NOTIFICATION_KINDS = [
  "follow",
  "mention",
  "reply",
  "dm",
  "reaction",
  "group_invite",
  "group_join_request",
  "group_join_approved",
  "group_role_changed",
  "report_result",
  "appeal_result",
] as const;
export type SocialNotificationKind = (typeof SOCIAL_NOTIFICATION_KINDS)[number];

/**
 * SocialDirectConversation DO 的同步头（ADR-0235 §协议契约，对齐 ADR-0229）。
 * `version` 是变更时钟（插入 / 编辑 / 删除 / 表情 / 置顶都 +1）；`resetVersion` 之前的客户端副本作废；
 * `lastSeq` 是最后一条消息的插入序（只做排序与未读计数）。
 */
export interface ChannelHead {
  readonly version: number;
  readonly resetVersion: number;
  readonly lastSeq: number;
}
