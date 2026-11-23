// 群进会话列表（ADR-0281 §1–§6，SIGLA-2290）：收件箱 DO 里的群条目、按频道的已读游标、群头拉取响应与收件箱 WS 的群帧。
// 线上形状在 `@sigla/social/contract`（ADR-0319），这里从契约派生 domain 用的类型名；群 DO → 收件箱 DO 的投影
//（同一 Worker 脚本内的 DO RPC，同版本部署）仍在这里定义。
import {
  GROUP_MUTE_DURATION_VALUES,
  type EndpointWire,
  type groupChannelHeadViewSchema,
  type groupChannelReadViewSchema,
  type groupHeadsEndpoint,
  type groupHeadViewSchema,
  type groupInboxEntryFrameSchema,
  type groupInboxEntryViewSchema,
  type groupInboxMentionViewSchema,
  type groupLatestMessageViewSchema,
  type groupMentionKindSchema,
  type inboxRpcParams,
  type Wire,
} from "../../contract";
import type { GroupNotifyLevel, GroupRole, GroupVisibility } from "../social.types";

export type { GroupNotifyLevel };

/** 群头里一个频道的当前状态（ADR-0281 §5）：只含读者能看到的频道（staff 频道按角色过滤后下发）。 */
export type GroupChannelHeadView = Wire<typeof groupChannelHeadViewSchema>;

/** 整群最新一条（受众为全体成员的频道里最新的那条）：发送者与 120 字预览，已删的正文为空。 */
export type GroupLatestMessageView = Wire<typeof groupLatestMessageViewSchema>;

/** `GET /api/social/v1/inbox/group-heads` 的一项：群资料 + 读者能看到的频道头 + 最新预览。 */
export type GroupHeadView = Wire<typeof groupHeadViewSchema>;

/** `GET /api/social/v1/inbox/group-heads`：服务端按「本人收件箱里的已加入群」逐群读，不信客户端给的列表。 */
export type GroupHeadsResponse = EndpointWire<typeof groupHeadsEndpoint>;

/** 每群群头的边缘缓存时长（ADR-0281 §5：每个机房每 5 秒至多打一次群 DO）。 */
export const GROUP_HEADS_CACHE_SECONDS = 5;

/** 按频道的已读游标：只前进。 */
export type GroupChannelReadView = Wire<typeof groupChannelReadViewSchema>;

/** 提及的两种（ADR-0281 §3）：被 @ / 被回复（回复对被回复者等同一次提及）。推送种类各一个。 */
export type GroupMentionKind = Wire<typeof groupMentionKindSchema>;

/** 收件箱里一条还没读到的提及（SIGLA-2293）：只列该频道已读游标之后的。 */
export type GroupInboxMentionView = Wire<typeof groupInboxMentionViewSchema>;

/** 条目里至多带多少条未读提及（列表 @ 数显示 99+，跳转一次只需最早的几条）。 */
export const GROUP_INBOX_MENTION_LIMIT = 100;

/** 群的限时静音档（ADR-0281 §6：到期前按 none 处理；「永久」= 通知级别 none，不另设一档）。 */
export const GROUP_MUTE_DURATIONS = GROUP_MUTE_DURATION_VALUES;
export type GroupMuteDuration = (typeof GROUP_MUTE_DURATIONS)[number];

/** 收件箱 DO 里的一个群条目（成员关系投影 + 本人列表状态，ADR-0281 §3）。 */
export type GroupInboxEntryView = Wire<typeof groupInboxEntryViewSchema>;

/** 群条目的一帧：`entry = null` = 已退出 / 被移出，客户端删掉这一行。 */
export type GroupInboxEntryFrame = Wire<typeof groupInboxEntryFrameSchema>;

// ── 收件箱 WS RPC（群部分，ADR-0281 §3）──

/** `markGroupRead(groupId, channelId, seq)`：客户端停留 / 滚到底后约 1 秒节流上报到本人收件箱 DO。 */
export type GroupMarkReadParams = Wire<(typeof inboxRpcParams)["markGroupRead"]>;

/** `pinGroup` / `unpinGroup`：群也吃同一个置顶上限（ADR-0281 §2：上限 5 对全部条目共用）。 */
export type GroupPinParams = Wire<(typeof inboxRpcParams)["pinGroup"]>;

/** 群条目通知级别（公开群 mentions / none，私密群多一档 all）。 */
export type GroupNotifyParams = Wire<(typeof inboxRpcParams)["groupNotify"]>;

/** `muteGroup`：限时静音 1 / 8 小时；`duration = null` = 取消静音。 */
export type GroupMuteParams = Wire<(typeof inboxRpcParams)["muteGroup"]>;

/**
 * 群 DO → 被提及者收件箱 DO 的一条提及（SIGLA-2293，经群 DO 的提及 outbox，按 (groupId, messageId) 幂等）。
 * 推送判定在收件箱：通知级别、限时静音、屏蔽了发送者（丢弃）、群已归档（不推）。
 */
export interface GroupMentionDelivery {
  readonly groupId: string;
  readonly channelId: string;
  readonly seq: number;
  readonly messageId: string;
  readonly senderId: string;
  readonly kind: GroupMentionKind;
  /** 正文前 120 字（推送预览与桌面通知；是否上锁屏由收件人的推送预览设置决定）。 */
  readonly preview: string | null;
  readonly at: string;
}

/**
 * 群 DO → 本人收件箱 DO 的成员关系投影（ADR-0281 §3）：我加入了哪些群、角色、加入时间、归档状态，
 * 外加「加入时各频道的 head」——游标从这里开始，不会一进群就几千条未读。`role = null` = 已退出 / 被移出。
 */
export interface GroupInboxMembershipUpdate {
  readonly groupId: string;
  readonly name: string;
  readonly visibility: GroupVisibility;
  readonly role: GroupRole | null;
  readonly joinedAt: string | null;
  readonly archivedAt: string | null;
  readonly heads: readonly { readonly channelId: string; readonly lastSeq: number }[];
  readonly version: number;
}

/**
 * 群 DO → 被邀请人收件箱 DO 的群邀请投影（ADR-0278 §7 / ADR-0281 §2，SIGLA-2307）：
 * 在 Requests 分区建一行「群邀请」，不计未读、不推送；接受后由成员关系投影转成正常群条目。
 */
export interface GroupInboxInvitation {
  readonly groupId: string;
  readonly invitationId: string;
  readonly name: string;
  readonly visibility: GroupVisibility;
  readonly inviterId: string;
  readonly invitedAt: string;
  readonly expiresAt: string | null;
  /** 群资料快照（SIGLA-2329）；升级前的调用方缺省。 */
  readonly iconUrl?: string | null;
  readonly memberCount?: number;
  readonly inviterName?: string | null;
  readonly version: number;
}

/**
 * 群 DO → 本人收件箱 DO 的私密群 `all` 摘要（ADR-0281 §6，SIGLA-2307）：每人每群每 60 秒至多一条，
 * 内容是「N 条新消息 + 最后一条预览」。收件箱据此广播条目并决定推 `${group_digest}`。
 */
export interface GroupDigestDelivery {
  readonly groupId: string;
  /** 这一窗里合并的条数（含最后一条）。 */
  readonly count: number;
  readonly channelId: string;
  readonly seq: number;
  readonly messageId: string;
  readonly preview: string | null;
  readonly at: string;
}
