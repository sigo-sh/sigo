// 私信（ADR-0252 §16 / §19，SIGLA-2134）：会话 WS 的 RPC 帧、收件箱 WS 的同步帧、会话 DO → 收件箱 DO 的投影更新。
// 线上形状在 `@sigla/social/contract`（ADR-0319），这里从契约派生 domain 用的类型名，外加会话 / 收件箱的领域常量。
// 会话 WS 的同步帧沿用频道协议（`channelSyncProtocol`）。

import {
  DM_MEMBERS_FRAME,
  DM_MUTE_DURATION_VALUES,
  DM_READ_FRAME,
  DM_RPC_ERROR_VALUES,
  DM_RPC_FRAME,
  DM_RPC_METHOD_VALUES,
  DM_RPC_RESULT_FRAME,
  DM_TYPING_FRAME,
  INBOX_DELTA_FRAME,
  INBOX_RPC_ERROR_VALUES,
  INBOX_RPC_FRAME,
  INBOX_RPC_METHOD_VALUES,
  INBOX_RPC_RESULT_FRAME,
  INBOX_SYNC_FRAME,
  type conversationInboxUpdateSchema,
  type dmAvailabilityEndpoint,
  type dmClientFrameSchema,
  type dmMembersFrameSchema,
  type dmMemberStatusSchema,
  type dmOpenEndpoint,
  type dmReadFrameSchema,
  type dmRpcParams,
  type dmRpcResultFrameSchema,
  type dmSendModeSchema,
  type dmTypingFrameSchema,
  type EndpointWire,
  type inboxClientFrameSchema,
  type inboxDeltaFrameSchema,
  type inboxEntryViewSchema,
  type inboxRpcParams,
  type inboxRpcResultFrameSchema,
  type inboxSyncFrameSchema,
  type Wire,
} from "../../contract";

export {
  DM_MEMBERS_FRAME,
  DM_READ_FRAME,
  DM_RPC_FRAME,
  DM_RPC_RESULT_FRAME,
  DM_TYPING_FRAME,
  INBOX_DELTA_FRAME,
  INBOX_RPC_FRAME,
  INBOX_RPC_RESULT_FRAME,
  INBOX_SYNC_FRAME,
};

// ── HTTP ──

/** `GET /api/social/v1/dm/availability?peer=`：无副作用。 */
export type DmAvailabilityResponse = EndpointWire<typeof dmAvailabilityEndpoint>;

/** 我在会话里的发送模式：request = 对方还没接受，我的消息作为请求送达。 */
export type DmSendMode = Wire<typeof dmSendModeSchema>;

/**
 * `POST /api/social/v1/dm/open { peer }`：幂等 get-or-create。已有会话按会话 DO 里的成员状态答，不再按对方现行策略重判；
 * `readOnly` = 对方已注销（SIGLA-2141）；`sharedGroup` = 双方同在某一个群（SIGLA-2304），旧服务端缺省按 false。
 */
export type DmOpenResponse = EndpointWire<typeof dmOpenEndpoint>;

/**
 * `POST /dm/open` 的拒绝码（SIGLA-2138）：`DM_UNAVAILABLE` = 不能私信这个人（不说明原因）；
 * `DM_REQUEST_GATE` = 发请求门槛未满（用户名不满 24 小时且 HL 账户没有成交）；`DM_REQUEST_LIMIT` = 今日请求额度用尽。
 */
export const DM_OPEN_DENIED_CODES = [
  "DM_UNAVAILABLE",
  "DM_REQUEST_GATE",
  "DM_REQUEST_LIMIT",
] as const;
export type DmOpenDeniedCode = (typeof DM_OPEN_DENIED_CODES)[number];

// ── 成员状态（ADR-0252 §3，SIGLA-2137）──

/** 会话对某成员的状态：request = 对他是待接受的消息请求（按成员各自计）。 */
export const DM_MEMBER_STATUSES = ["request", "accepted"] as const;
export type DmMemberStatus = Wire<typeof dmMemberStatusSchema>;

/**
 * 双方的成员状态，按收帧者视角给（握手时一帧、状态变化时再推）：
 * `self = request` → 我收到的是消息请求（可接受 / 删除，回复即接受）；`peer = request` → 我发出的是请求（只能发一条纯文本）。
 */
export type DmMembersFrame = Wire<typeof dmMembersFrameSchema>;

// ── 会话 WS RPC（客户端 → DO）──

export const DM_RPC_METHODS = DM_RPC_METHOD_VALUES;
export type DmRpcMethod = (typeof DM_RPC_METHODS)[number];

/** `send`：`messageId` 是客户端 ULID 幂等键；纯图片消息正文可为空串；卡片与正文二选一、请求未接受时不能发。 */
export type DmSendParams = Wire<(typeof dmRpcParams)["send"]>;
/** 图片上传票据：`POST /dm/:conversationId/media` 返回，发送时随消息提交。 */
export type DmSendAttachment = NonNullable<DmSendParams["attachments"]>[number];
/** `edit(seq, body)`：只能改自己的、时限内、未撤回的消息。 */
export type DmEditParams = Wire<(typeof dmRpcParams)["edit"]>;
/** `unsend(seq)`：只能撤回自己的、时限内的消息。 */
export type DmUnsendParams = Wire<(typeof dmRpcParams)["unsend"]>;
/** `react(seq, emoji, active)`：`active = true` 加、`false` 取消（同一 emoji 每人一条，幂等）。 */
export type DmReactParams = Wire<(typeof dmRpcParams)["react"]>;

// ── 会话 WS 的临时帧（双方可见，不落库，SIGLA-2136）──

/** 对方读到哪（对等 + 请求态过滤后的结果）；`visible = false` 时调用方必须隐藏任何已读痕迹。 */
export type DmReadFrame = Wire<typeof dmReadFrameSchema>;

/** 正在输入：只经会话 WS 广播、全量替换、TTL 30 秒，不落库。`expiresAt` 在 typing=false 时为 null。 */
export type DmTypingFrame = Wire<typeof dmTypingFrameSchema>;

export const DM_TYPING_TTL_MS = 30_000;

export type DmEphemeralFrame = DmReadFrame | DmTypingFrame | DmMembersFrame;

/** 客户端 → 会话 DO 的 RPC 帧（契约按方法定了入参形状）。 */
export type DmRpcRequest = Wire<typeof dmClientFrameSchema>;

export const DM_RPC_ERRORS = DM_RPC_ERROR_VALUES;
export type DmRpcError = (typeof DM_RPC_ERRORS)[number];

export type DmRpcResult = Wire<typeof dmRpcResultFrameSchema>;

// ── 收件箱（ADR-0252 §14）──

/**
 * 会话 DO 投给某个成员收件箱的一行全量快照。收件箱按 `(conversationId, version)` 幂等：只收比已存更大的 version。
 * 未读数由会话 DO 按该成员的已读与清空游标算好（`readSeq` 记下算它的已读位置）。
 */
export type ConversationInboxUpdate = Wire<typeof conversationInboxUpdateSchema>;

/** 客户端看到的收件箱一行：投影 + 本用户的列表操作 + 产出它的事件 rev。 */
export type InboxEntryView = Wire<typeof inboxEntryViewSchema>;

/**
 * 连上那一帧（先订阅、再快照、再回放）：游标在保留内 → delta（游标之后变过的行，按会话去重取最新）；
 * 否则 reset（全量行，客户端整表替换）。`rev` = 服务端当前日志头。群条目（ADR-0281 §3）与私信行共用同一份 rev 日志。
 */
export type InboxSyncFrame = Wire<typeof inboxSyncFrameSchema>;

/** 之后每次投影变更一帧。 */
export type InboxDeltaFrame = Wire<typeof inboxDeltaFrameSchema>;

export type InboxWireFrame = InboxSyncFrame | InboxDeltaFrame;

/** 事件日志保留：7 天或 1000 条，先到为准（ADR-0252 §14）。 */
export const INBOX_LOG_RETENTION = { maxAgeMs: 7 * 86_400_000, maxEntries: 1000 } as const;

// ── 收件箱 WS RPC（列表操作，SIGLA-2140）──

/** 置顶上限：每用户最多 5 个会话（ADR-0252 §6）。 */
export const DM_PIN_LIMIT = 5;

/** 静音时长档：1 小时 / 8 小时 / 永久（ADR-0252 §6）。 */
export const DM_MUTE_DURATIONS = DM_MUTE_DURATION_VALUES;
export type DmMuteDuration = (typeof DM_MUTE_DURATIONS)[number];

/** 「永久」的静音截止时刻（ISO 极大值；列表只判 `mutedUntil !== null`，推送决策同样只看到期时间）。 */
export const DM_MUTE_FOREVER_UNTIL = "9999-12-31T23:59:59.999Z";

export const DM_MUTE_DURATION_MS: Readonly<Record<Exclude<DmMuteDuration, "forever">, number>> = {
  "1h": 3_600_000,
  "8h": 28_800_000,
};

export const INBOX_RPC_METHODS = INBOX_RPC_METHOD_VALUES;
export type InboxRpcMethod = (typeof INBOX_RPC_METHODS)[number];

/** 客户端 → 收件箱 DO 的 RPC 帧（契约按方法定了入参形状）。 */
export type InboxRpcRequest = Wire<typeof inboxClientFrameSchema>;

export const INBOX_RPC_ERRORS = INBOX_RPC_ERROR_VALUES;
export type InboxRpcError = (typeof INBOX_RPC_ERRORS)[number];

export type InboxRpcResult = Wire<typeof inboxRpcResultFrameSchema>;

export type InboxPinParams = Wire<(typeof inboxRpcParams)["pin"]>;
/** `duration = null` = 取消静音。 */
export type InboxMuteParams = Wire<(typeof inboxRpcParams)["mute"]>;
export type InboxClearParams = Wire<(typeof inboxRpcParams)["clearHistory"]>;
