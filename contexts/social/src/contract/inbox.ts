import { z } from "zod";

import { defineEndpoint, defineSocket } from "@sigla/contract-kit";

import {
  CHANNEL_KIND_VALUES,
  channelAudienceSchema,
  CONVERSATION_FOLDER_VALUES,
  DM_REQUEST_SPAM_SIGNAL_VALUES,
  groupNotifyLevelSchema,
  groupRoleSchema,
  groupVisibilitySchema,
  idParam,
  SOCIAL_API_BASE,
  timeSchema,
  unknownServerFrameSchema,
} from "./base";

/**
 * 会话列表（ADR-0252 §14 私信行，ADR-0281 §1–§6 群条目）：收件箱 WS 的同步帧与列表操作 RPC、群头拉取端点。
 */

const EXAMPLE_USER = "7a2e4b1c-9d3f-4e5a-8b6c-1d2e3f4a5b6c";
const EXAMPLE_GROUP = "01JD8Z6Q4M2N7P9R3S5T7V9X1Y";
const EXAMPLE_CHANNEL = "01JD8Z6Q4M2N7P9R3S5T7V9X2Z";
const EXAMPLE_CONVERSATION = "dm_k7q2m4x2p3v6n6c2t5w2z2y4r3b3d7f2k7q2m4x2p3v6n6c2abcd";

// ── 私信行 ──

/** 会话 DO 投给某个成员收件箱的一行全量快照（未读数由会话 DO 算好）。 */
const conversationInboxUpdateShape = {
  conversationId: z.string(),
  kind: z.enum(CHANNEL_KIND_VALUES),
  peerId: z.string().nullable(),
  version: z.number().int(),
  lastSeq: z.number().int(),
  lastMessageId: z.string().nullable(),
  lastSenderId: z.string().nullable(),
  preview: z.string().nullable(),
  lastMessageAt: timeSchema.nullable(),
  /** 最后一条已被撤回（SIGLA-2139）。 */
  lastMessageUnsent: z.boolean(),
  /** 最后一条带图片（SIGLA-2144）；旧投影缺省，按 false 读。 */
  lastMessageHasImage: z.exactOptional(z.boolean()),
  readSeq: z.number().int(),
  unreadCount: z.number().int(),
  folder: z.enum(CONVERSATION_FOLDER_VALUES),
  /** 待接受请求被判为「可能是垃圾」的那条依据（SIGLA-2138）；null = 不是垃圾格。 */
  requestSignal: z.enum(DM_REQUEST_SPAM_SIGNAL_VALUES).nullable(),
};

export const conversationInboxUpdateSchema = z.object(conversationInboxUpdateShape);

/** 客户端看到的收件箱一行：投影 + 本用户的列表操作 + 产出它的事件 rev。 */
export const inboxEntryViewSchema = z.object({
  ...conversationInboxUpdateShape,
  pinnedAt: timeSchema.nullable(),
  mutedUntil: timeSchema.nullable(),
  hiddenAt: timeSchema.nullable(),
  rev: z.number().int(),
});

// ── 群条目 ──

export const groupChannelReadViewSchema = z.object({
  channelId: z.string(),
  readSeq: z.number().int(),
});

/** 提及的两种（ADR-0281 §3）：被 @ / 被回复。 */
export const groupMentionKindSchema = z.enum(["mention", "reply"]);

/** 收件箱里一条还没读到的提及（SIGLA-2293）。 */
export const groupInboxMentionViewSchema = z.object({
  channelId: z.string(),
  seq: z.number().int(),
  messageId: z.string(),
  senderId: z.string(),
  kind: groupMentionKindSchema,
  preview: z.string().nullable(),
  at: timeSchema,
});

/** 收件箱 DO 里的一个群条目（成员关系投影 + 本人列表状态）。 */
export const groupInboxEntryViewSchema = z.object({
  groupId: z.string(),
  name: z.string(),
  role: groupRoleSchema,
  visibility: groupVisibilitySchema,
  joinedAt: timeSchema,
  archivedAt: timeSchema.nullable(),
  notify: groupNotifyLevelSchema,
  pinnedAt: timeSchema.nullable(),
  /** `invited` = 收到群邀请、在 Requests 分区等接受（SIGLA-2307）；旧服务端缺省 = active。 */
  state: z.exactOptional(z.enum(["active", "invited"])),
  invitedAt: z.exactOptional(timeSchema.nullable()),
  invitedBy: z.exactOptional(z.string().nullable()),
  inviteExpiresAt: z.exactOptional(timeSchema.nullable()),
  invitationId: z.exactOptional(z.string().nullable()),
  /** 群资料快照（SIGLA-2329，只有 `state = invited` 时有）。 */
  inviteIconUrl: z.exactOptional(z.string().nullable()),
  inviteMemberCount: z.exactOptional(z.number().int().nullable()),
  inviteInviterName: z.exactOptional(z.string().nullable()),
  reads: z.array(groupChannelReadViewSchema),
  lastReadAt: timeSchema.nullable(),
  mutedUntil: timeSchema.nullable(),
  mentions: z.array(groupInboxMentionViewSchema),
  lastMentionAt: timeSchema.nullable(),
  version: z.number().int(),
  rev: z.number().int(),
});

/** 群条目的一帧：`entry = null` = 已退出 / 被移出，客户端删掉这一行。 */
export const groupInboxEntryFrameSchema = z.object({
  groupId: z.string(),
  entry: groupInboxEntryViewSchema.nullable(),
  rev: z.number().int(),
});

// ── 群头（HTTP）──

export const groupChannelHeadViewSchema = z.object({
  channelId: z.string(),
  audience: channelAudienceSchema,
  lastSeq: z.number().int(),
  lastMessageAt: timeSchema.nullable(),
});

export const groupLatestMessageViewSchema = z.object({
  channelId: z.string(),
  seq: z.number().int(),
  senderId: z.string(),
  preview: z.string().nullable(),
  /** 这条带图（SIGLA-2294）；旧服务端缺省 = false。 */
  hasImage: z.exactOptional(z.boolean()),
  at: timeSchema,
});

export const groupHeadViewSchema = z.object({
  groupId: z.string(),
  name: z.string(),
  visibility: groupVisibilitySchema,
  archived: z.boolean(),
  myRole: groupRoleSchema,
  channels: z.array(groupChannelHeadViewSchema),
  latest: groupLatestMessageViewSchema.nullable(),
  /** 列表行头像素材（SIGLA-2332）；旧服务端 / 旧边缘缓存缺省。 */
  groupKey: z.exactOptional(z.string().nullable()),
  official: z.exactOptional(z.boolean()),
  iconUrl: z.exactOptional(z.string().nullable()),
});

/** 群头拉取（ADR-0281 §5）：服务端按本人收件箱里的已加入群逐群读，不信客户端给的列表。 */
export const groupHeadsEndpoint = defineEndpoint({
  method: "GET",
  path: `${SOCIAL_API_BASE}/inbox/group-heads`,
  request: z.strictObject({}),
  response: z.object({ groups: z.array(groupHeadViewSchema), at: timeSchema }),
  errors: [],
  examples: [
    {
      name: "one group with a latest preview",
      request: {},
      response: {
        groups: [
          {
            groupId: EXAMPLE_GROUP,
            name: "BTC",
            visibility: "public",
            archived: false,
            myRole: "member",
            channels: [
              {
                channelId: EXAMPLE_CHANNEL,
                audience: "members",
                lastSeq: 42,
                lastMessageAt: "2026-11-20T08:00:00.000Z",
              },
            ],
            latest: {
              channelId: EXAMPLE_CHANNEL,
              seq: 42,
              senderId: EXAMPLE_USER,
              preview: "gm",
              hasImage: false,
              at: "2026-11-20T08:00:00.000Z",
            },
            groupKey: "asset:BTC",
            official: true,
            iconUrl: null,
          },
        ],
        at: "2026-11-20T08:00:01.000Z",
      },
    },
    { name: "no groups", request: {}, response: { groups: [], at: "2026-11-20T08:00:01.000Z" } },
  ],
});

// ── 收件箱 WS ──

export const INBOX_SOCKET_PATH = `${SOCIAL_API_BASE}/inbox/socket`;
export const INBOX_SYNC_FRAME = "sigla_inbox_sync";
export const INBOX_DELTA_FRAME = "sigla_inbox_delta";
export const INBOX_RPC_FRAME = "sigla_inbox_rpc";
export const INBOX_RPC_RESULT_FRAME = "sigla_inbox_rpc_result";

export const INBOX_RPC_ERROR_VALUES = [
  "BAD_REQUEST",
  "NOT_FOUND",
  "PIN_LIMIT",
  "INTERNAL_ERROR",
] as const;

export const DM_MUTE_DURATION_VALUES = ["1h", "8h", "forever"] as const;
export const GROUP_MUTE_DURATION_VALUES = ["1h", "8h"] as const;

const conversationIdParam = z.strictObject({ conversationId: idParam });

/** 收件箱 WS RPC 各方法的入参（客户端输入，严格）。置顶 / 取消置顶由方法名决定，`pinned` 只是冗余回显。 */
export const inboxRpcParams = {
  pin: z.strictObject({ conversationId: idParam, pinned: z.exactOptional(z.boolean()) }),
  unpin: z.strictObject({ conversationId: idParam, pinned: z.exactOptional(z.boolean()) }),
  /** `duration = null` = 取消静音。 */
  mute: z.strictObject({
    conversationId: idParam,
    duration: z.enum(DM_MUTE_DURATION_VALUES).nullable(),
  }),
  clearHistory: conversationIdParam,
  /** 群：标已读（ADR-0281 §3，约 1 秒节流由客户端保证）。 */
  markGroupRead: z.strictObject({ groupId: idParam, channelId: idParam, seq: z.number().int() }),
  pinGroup: z.strictObject({ groupId: idParam, pinned: z.exactOptional(z.boolean()) }),
  unpinGroup: z.strictObject({ groupId: idParam, pinned: z.exactOptional(z.boolean()) }),
  groupNotify: z.strictObject({ groupId: idParam, notify: groupNotifyLevelSchema }),
  /** 群：限时静音 1 / 8 小时（SIGLA-2293）；`duration = null` = 取消。 */
  muteGroup: z.strictObject({
    groupId: idParam,
    duration: z.enum(GROUP_MUTE_DURATION_VALUES).nullable(),
  }),
} as const;

export type InboxRpcMethodName = keyof typeof inboxRpcParams;
export const INBOX_RPC_METHOD_VALUES = Object.keys(inboxRpcParams) as readonly InboxRpcMethodName[];

const dmEntryResult = z.object({ entry: inboxEntryViewSchema });
const groupEntryResult = z.object({ entry: groupInboxEntryViewSchema });

/** 收件箱 WS RPC 各方法成功时的 `result`（宽进）。 */
export const inboxRpcResults = {
  pin: dmEntryResult,
  unpin: dmEntryResult,
  mute: dmEntryResult,
  clearHistory: z.object({ cleared: z.boolean() }),
  markGroupRead: groupEntryResult,
  pinGroup: groupEntryResult,
  unpinGroup: groupEntryResult,
  groupNotify: groupEntryResult,
  muteGroup: groupEntryResult,
} as const satisfies Record<InboxRpcMethodName, z.ZodType>;

function rpcFrame<const M extends InboxRpcMethodName>(method: M) {
  return z.strictObject({
    type: z.literal(INBOX_RPC_FRAME),
    id: z.string().min(1).max(64),
    method: z.literal(method),
    params: inboxRpcParams[method],
  });
}

export const inboxClientFrameSchema = z.discriminatedUnion("method", [
  rpcFrame("pin"),
  rpcFrame("unpin"),
  rpcFrame("mute"),
  rpcFrame("clearHistory"),
  rpcFrame("markGroupRead"),
  rpcFrame("pinGroup"),
  rpcFrame("unpinGroup"),
  rpcFrame("groupNotify"),
  rpcFrame("muteGroup"),
]);

/**
 * 连上那一帧：游标在保留内 → delta（游标之后变过的行）；否则 reset（全量，客户端整表替换）。`rev` = 服务端当前日志头。
 * 群条目与私信行共用同一份 rev 日志。
 */
export const inboxSyncFrameSchema = z.object({
  type: z.literal(INBOX_SYNC_FRAME),
  mode: z.enum(["delta", "reset"]),
  rev: z.number().int(),
  entries: z.array(inboxEntryViewSchema),
  groups: z.exactOptional(z.array(groupInboxEntryFrameSchema)),
});

export const inboxDeltaFrameSchema = z.object({
  type: z.literal(INBOX_DELTA_FRAME),
  rev: z.number().int(),
  entries: z.array(inboxEntryViewSchema),
  groups: z.exactOptional(z.array(groupInboxEntryFrameSchema)),
});

export const inboxRpcResultFrameSchema = z.discriminatedUnion("ok", [
  z.object({
    type: z.literal(INBOX_RPC_RESULT_FRAME),
    id: z.string(),
    ok: z.literal(true),
    result: z.unknown(),
  }),
  z.object({
    type: z.literal(INBOX_RPC_RESULT_FRAME),
    id: z.string(),
    ok: z.literal(false),
    error: z.enum(INBOX_RPC_ERROR_VALUES),
  }),
]);

export const inboxServerFrameSchema = z.union([
  inboxSyncFrameSchema,
  inboxDeltaFrameSchema,
  inboxRpcResultFrameSchema,
  // 后加的帧类型：老客户端按 `type` 丢掉（宽进，兼容测试据此放行新帧）。
  unknownServerFrameSchema,
]);

const EXAMPLE_ENTRY = {
  conversationId: EXAMPLE_CONVERSATION,
  kind: "dm",
  peerId: EXAMPLE_USER,
  version: 7,
  lastSeq: 12,
  lastMessageId: "01JD8Z6Q4M2N7P9R3S5T7V9X1Y",
  lastSenderId: EXAMPLE_USER,
  preview: "gm",
  lastMessageAt: "2026-11-20T08:00:00.000Z",
  lastMessageUnsent: false,
  lastMessageHasImage: false,
  readSeq: 11,
  unreadCount: 1,
  folder: "primary",
  requestSignal: null,
  pinnedAt: "2026-11-20T08:01:00.000Z",
  mutedUntil: null,
  hiddenAt: null,
  rev: 31,
} as const;

/** `?rev=` 续传；凭据走 `sigla.bearer` 子协议。 */
export const inboxSocket = defineSocket({
  path: INBOX_SOCKET_PATH,
  clientMessage: inboxClientFrameSchema,
  serverMessage: inboxServerFrameSchema,
  examples: [
    {
      name: "reset, then pin a conversation",
      clientMessages: [
        {
          type: INBOX_RPC_FRAME,
          id: "i1",
          method: "pin",
          params: { conversationId: EXAMPLE_CONVERSATION, pinned: true },
        },
        {
          type: INBOX_RPC_FRAME,
          id: "i2",
          method: "markGroupRead",
          params: { groupId: EXAMPLE_GROUP, channelId: EXAMPLE_CHANNEL, seq: 42 },
        },
      ],
      serverMessages: [
        { type: INBOX_SYNC_FRAME, mode: "reset", rev: 30, entries: [], groups: [] },
        { type: INBOX_DELTA_FRAME, rev: 31, entries: [EXAMPLE_ENTRY] },
        { type: INBOX_RPC_RESULT_FRAME, id: "i1", ok: true, result: { entry: EXAMPLE_ENTRY } },
      ],
    },
    {
      name: "pin limit",
      clientMessages: [
        { type: INBOX_RPC_FRAME, id: "i3", method: "pinGroup", params: { groupId: EXAMPLE_GROUP } },
      ],
      serverMessages: [{ type: INBOX_RPC_RESULT_FRAME, id: "i3", ok: false, error: "PIN_LIMIT" }],
    },
  ],
});
