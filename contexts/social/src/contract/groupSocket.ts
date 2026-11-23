import { z } from "zod";

import { defineSocket } from "@sigla/contract-kit";

import { groupRoleSchema, GROUPS_API_BASE, idParam, unknownServerFrameSchema } from "./base";
import { dmCardInputSchema } from "./card";
import {
  EXAMPLE_CHANNEL_ID,
  EXAMPLE_GROUP_ID,
  EXAMPLE_GROUP_MESSAGE,
  EXAMPLE_GROUP_PIN,
  groupMessageViewSchema,
  groupNoticeViewSchema,
  groupPinViewSchema,
} from "./groupViews";

/**
 * 群扇出分片 WS（ADR-0279 §2 §3 §7，SIGLA-2289 起）：`GET …/groups/:groupId/socket`，凭据是 `POST …/connect` 领的 60 秒票据
 * （子协议 `sigla.group-ticket, <ticket>`，不进 URL）。连上不下发历史：hello 只给各频道最新序号，缺口走 HTTP keyset 补拉。
 * 一条连接只对 `watch` 的频道收全文，其它频道只收 head。
 */

export const GROUP_SOCKET_PATH = `${GROUPS_API_BASE}/:groupId/socket`;

export function groupSocketPath(groupId: string): string {
  return `${GROUPS_API_BASE}/${encodeURIComponent(groupId)}/socket`;
}

/** 分片 WS 的票据子协议：`Sec-WebSocket-Protocol: sigla.group-ticket, <ticket>`。 */
export const GROUP_TICKET_WS_PROTOCOL = "sigla.group-ticket";

export const GROUP_HELLO_FRAME = "sigla_group_hello";
export const GROUP_BATCH_FRAME = "sigla_group_batch";
export const GROUP_ONLINE_FRAME = "sigla_group_online";
export const GROUP_MESSAGE_CHANGE_FRAME = "sigla_group_message_change";
export const GROUP_PINS_FRAME = "sigla_group_pins";
export const GROUP_REVOKED_FRAME = "sigla_group_revoked";
export const GROUP_NOTICE_FRAME = "sigla_group_notice";
export const GROUP_PROFILE_FRAME = "sigla_group_profile";
export const GROUP_RPC_FRAME = "sigla_group_rpc";
export const GROUP_RPC_RESULT_FRAME = "sigla_group_rpc_result";

// ── 服务端 → 客户端 ──

export const groupChannelHeadSchema = z.object({
  channelId: z.string(),
  lastSeq: z.number().int(),
});

/** 连上那一帧：身份、各频道最新序号与在线数，不带任何消息。 */
export const groupHelloFrameSchema = z.object({
  type: z.literal(GROUP_HELLO_FRAME),
  groupId: z.string(),
  role: groupRoleSchema.nullable(),
  heads: z.array(groupChannelHeadSchema),
  online: z.number().int(),
});

/** 一个合批窗口（≤ 100 ms）里本连接能读到的新消息（只含正在看的频道）+ 本批涉及频道的最新序号。 */
export const groupBatchFrameSchema = z.object({
  type: z.literal(GROUP_BATCH_FRAME),
  messages: z.array(groupMessageViewSchema),
  heads: z.array(groupChannelHeadSchema),
});

/** 在线数（5 秒节拍，变了才发）。 */
export const groupOnlineFrameSchema = z.object({
  type: z.literal(GROUP_ONLINE_FRAME),
  online: z.number().int(),
});

/** 编辑 / 撤回 / 表情变化：按 `seq` 覆盖本地那条。 */
export const groupMessageChangeFrameSchema = z.object({
  type: z.literal(GROUP_MESSAGE_CHANGE_FRAME),
  channelId: z.string(),
  messages: z.array(groupMessageViewSchema),
});

/** 置顶列表变化：每次给完整列表。 */
export const groupPinsFrameSchema = z.object({
  type: z.literal(GROUP_PINS_FRAME),
  channelId: z.string(),
  pins: z.array(groupPinViewSchema),
});

/** 处置撤权帧：封禁 / 移出 / 社交撤权 / 公开转私密（访客被断开）时先发这一帧，客户端停止自动重连。 */
export const groupRevokedFrameSchema = z.object({
  type: z.literal(GROUP_REVOKED_FRAME),
  reason: z.enum(["banned", "kicked", "suspended", "private"]),
});

/** 处置通知帧：AutoMod 禁言 / 被删消息 / 被标待审，只发给本人。 */
export const groupNoticeFrameSchema = z.object({
  type: z.literal(GROUP_NOTICE_FRAME),
  notice: groupNoticeViewSchema,
});

/** 群资料 / 频道表 / 成员角色变了：客户端按自己的身份重拉群视图（不携带快照）。 */
export const groupProfileFrameSchema = z.object({ type: z.literal(GROUP_PROFILE_FRAME) });

export const GROUP_RPC_ERROR_VALUES = [
  "BAD_REQUEST",
  "INVALID_BODY",
  "NOT_MEMBER",
  "CHANNEL_READ_ONLY",
  "GROUP_ARCHIVED",
  "CHANNEL_NOT_FOUND",
  /** 平台级社交撤权中（ADR-0282 §8）：群里只能读。 */
  "SOCIAL_SUSPENDED",
  /** AutoMod 自动禁言中（ADR-0282 §2）；`retryAfterSeconds` 给到期剩余秒数。 */
  "TIMED_OUT",
  /** 首次在群里发言 / 建群前须同意社区规则（ADR-0282 §8）。 */
  "TERMS_REQUIRED",
  /** 入群冷静期（公开群入群不满 10 分钟）；`retryAfterSeconds` 给剩余秒数。 */
  "JOIN_COOLDOWN",
  /** 每人每群令牌桶（5 条 / 10 秒，新成员档 1 条 / 10 秒）；`retryAfterSeconds` 给剩余秒数。 */
  "RATE_LIMITED",
  /** 频道慢速模式；`retryAfterSeconds` 给剩余秒数。 */
  "SLOW_MODE",
  /** 60 秒内发过同样的归一化正文；`retryAfterSeconds` 给剩余秒数。 */
  "DUPLICATE",
  /** 正文命中密钥强证据（复用私信 `dmSecretScan`），对所有人无豁免。 */
  "SECRET_DETECTED",
  /** 外链不在白名单 / 新成员档不能发链接（R7，SIGLA-2303）。 */
  "LINK_NOT_ALLOWED",
  /** 正文里有 EVM / BTC / Solana 地址（R8，SIGLA-2303）；admin 及以上豁免。 */
  "ADDRESS_NOT_ALLOWED",
  /** 单条 @ 用户超过 5 个（新成员 1 个，R9，SIGLA-2303）。 */
  "TOO_MANY_MENTIONS",
  /** 命中平台 / 群屏蔽词（R10，SIGLA-2303）；不回显命中词。 */
  "BLOCKED_TERM",
  /** 防突袭期间新加入的成员不能发言（ADR-0282 §2，SIGLA-2303）。 */
  "RAID_MODE",
  /** 新成员档不能发图片（R11 媒体档）。 */
  "MEDIA_NOT_ALLOWED",
  /** 同一 `clientMessageId` 被另一个发送者 / 另一个频道用过。 */
  "MESSAGE_ID_CONFLICT",
  /** 消息不存在或已撤回。 */
  "MESSAGE_NOT_FOUND",
  /** 只能改 / 撤回自己的消息。 */
  "NOT_SENDER",
  /** 超过 15 分钟编辑时限。 */
  "EDIT_WINDOW_CLOSED",
  /** 消息已归档（超过 72 小时外迁到 R2，ADR-0279 §6）：只读，不能编辑或点表情（作者撤回照常）。 */
  "MESSAGE_ARCHIVED",
  /** 引用的原消息不存在或已撤回（同频道）。 */
  "REPLY_NOT_FOUND",
  "INVALID_EMOJI",
  /** 一条消息上的表情种类已满 20 种。 */
  "REACTION_LIMIT",
  /** 置顶需要 moderator 及以上。 */
  "FORBIDDEN",
  /** `@全体` 只有 admin 及以上能用（ADR-0281 §6）。 */
  "MENTION_ALL_FORBIDDEN",
  /** 本频道置顶已满 50 条。 */
  "PIN_LIMIT",
  /** 图片票据不存在 / 不是本人的 / 不在本频道 / 过期 / 已用过，或超过 4 张。 */
  "INVALID_ATTACHMENT",
  /** 卡片载荷形状不对，或卡片与正文 / 图片同时出现（SIGLA-2295）。 */
  "INVALID_CARD",
  /** strategy 卡片引用的不是已发布快照（SIGLA-2295，与私信同口径）。 */
  "CARD_NOT_PUBLISHED",
  "INTERNAL_ERROR",
] as const;

/**
 * RPC 结果帧。成功时 `result`：`send` / `edit` / `unsend` / `react` 回落库的那条；`watch` 回正在看的频道；
 * `pin` / `unpin` 回本频道最新的置顶列表（按方法查 `groupRpcResults`）。失败时 LIMIT 类拒绝带 `retryAfterSeconds`。
 */
export const groupRpcResultFrameSchema = z.discriminatedUnion("ok", [
  z.object({
    type: z.literal(GROUP_RPC_RESULT_FRAME),
    id: z.string(),
    ok: z.literal(true),
    result: z.unknown(),
  }),
  z.object({
    type: z.literal(GROUP_RPC_RESULT_FRAME),
    id: z.string(),
    ok: z.literal(false),
    error: z.enum(GROUP_RPC_ERROR_VALUES),
    retryAfterSeconds: z.exactOptional(z.number()),
  }),
]);

export const groupServerFrameSchema = z.union([
  groupHelloFrameSchema,
  groupBatchFrameSchema,
  groupOnlineFrameSchema,
  groupMessageChangeFrameSchema,
  groupPinsFrameSchema,
  groupRevokedFrameSchema,
  groupNoticeFrameSchema,
  groupProfileFrameSchema,
  groupRpcResultFrameSchema,
  // 后加的帧类型：老客户端按 `type` 丢掉（宽进，兼容测试据此放行新帧）。
  unknownServerFrameSchema,
]);

// ── 客户端 → 分片 → 群 DO（RPC）──

/** 结构化提及（客户端发出，严格）：区间由群 DO 校验落在正文内且以 `@` 起头。 */
export const groupMentionEntityInputSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("user"),
    start: z.number().int(),
    end: z.number().int(),
    userId: idParam,
  }),
  z.strictObject({ kind: z.literal("all"), start: z.number().int(), end: z.number().int() }),
]);

/** 单条消息的提及区间上限（协议形状闸）。 */
export const GROUP_MENTION_ENTITY_LIMIT = 20;

/** 币种标签（客户端发出，严格）：区间由群 DO 校验落在正文内、以 `$` 起头且符号合语法（SIG-251）。 */
export const groupCashtagEntityInputSchema = z.strictObject({
  kind: z.literal("cashtag"),
  start: z.number().int(),
  end: z.number().int(),
  symbol: z.string().min(1).max(32),
});

/** 单条消息的币种标签上限（协议形状闸，与私信同口径）。 */
export const GROUP_CASHTAG_ENTITY_LIMIT = 50;

const channelId = idParam;
const seq = z.number().int();

/** 分片 WS RPC 各方法的入参（客户端输入，严格；业务校验在群 DO）。 */
export const groupRpcParams = {
  send: z.strictObject({
    /** 客户端 ULID 幂等键：断线重连后重发不产生第二条。 */
    clientMessageId: z.string().min(1).max(64),
    channelId,
    body: z.string(),
    replyToSeq: z.exactOptional(seq.nullable()),
    mentions: z.exactOptional(
      z.array(groupMentionEntityInputSchema).max(GROUP_MENTION_ENTITY_LIMIT),
    ),
    cashtags: z.exactOptional(
      z.array(groupCashtagEntityInputSchema).max(GROUP_CASHTAG_ENTITY_LIMIT),
    ),
    attachments: z.exactOptional(
      z.array(z.strictObject({ token: z.string().min(1).max(256) })).max(4),
    ),
    card: z.exactOptional(dmCardInputSchema),
  }),
  /** 切换正在看的频道（重连后须重发）。 */
  watch: z.strictObject({ channelId }),
  /**
   * 编辑：正文 + 已选 mention / cashtag（形状同 `send`，SIG-255）。缺省 = 只按新正文重算外链，
   * 保留区间内容没变的旧实体（老客户端）。群 DO 按 trim 后的正文校验区间。
   */
  edit: z.strictObject({
    channelId,
    seq,
    body: z.string(),
    mentions: z.exactOptional(
      z.array(groupMentionEntityInputSchema).max(GROUP_MENTION_ENTITY_LIMIT),
    ),
    cashtags: z.exactOptional(
      z.array(groupCashtagEntityInputSchema).max(GROUP_CASHTAG_ENTITY_LIMIT),
    ),
  }),
  unsend: z.strictObject({ channelId, seq }),
  react: z.strictObject({ channelId, seq, emoji: z.string(), active: z.boolean() }),
  pin: z.strictObject({ channelId, seq }),
  unpin: z.strictObject({ channelId, seq }),
} as const;

export type GroupRpcMethodName = keyof typeof groupRpcParams;
export const GROUP_RPC_METHOD_VALUES = Object.keys(groupRpcParams) as readonly GroupRpcMethodName[];

const messageResult = z.object({ message: groupMessageViewSchema });
const pinsResult = z.object({ pins: z.array(groupPinViewSchema) });

export const groupRpcResults = {
  send: messageResult,
  watch: z.object({ watching: z.string() }),
  edit: messageResult,
  unsend: messageResult,
  react: messageResult,
  pin: pinsResult,
  unpin: pinsResult,
} as const satisfies Record<GroupRpcMethodName, z.ZodType>;

function rpcFrame<const M extends GroupRpcMethodName>(method: M) {
  return z.strictObject({
    type: z.literal(GROUP_RPC_FRAME),
    id: z.string().min(1).max(64),
    method: z.literal(method),
    params: groupRpcParams[method],
  });
}

export const groupClientFrameSchema = z.discriminatedUnion("method", [
  rpcFrame("send"),
  rpcFrame("watch"),
  rpcFrame("edit"),
  rpcFrame("unsend"),
  rpcFrame("react"),
  rpcFrame("pin"),
  rpcFrame("unpin"),
]);

export const groupChannelSocket = defineSocket({
  path: GROUP_SOCKET_PATH,
  clientMessage: groupClientFrameSchema,
  serverMessage: groupServerFrameSchema,
  examples: [
    {
      name: "hello, watch, send with a mention",
      clientMessages: [
        {
          type: GROUP_RPC_FRAME,
          id: "g1",
          method: "watch",
          params: { channelId: EXAMPLE_CHANNEL_ID },
        },
        {
          type: GROUP_RPC_FRAME,
          id: "g2",
          method: "send",
          params: {
            clientMessageId: EXAMPLE_GROUP_MESSAGE.id,
            channelId: EXAMPLE_CHANNEL_ID,
            body: "@kai gm",
            replyToSeq: null,
            mentions: [
              { kind: "user", start: 0, end: 4, userId: "0f8e2d6a-3b1c-4e5f-9a7b-2c4d6e8f0a1b" },
            ],
          },
        },
      ],
      serverMessages: [
        {
          type: GROUP_HELLO_FRAME,
          groupId: EXAMPLE_GROUP_ID,
          role: "member",
          heads: [{ channelId: EXAMPLE_CHANNEL_ID, lastSeq: 41 }],
          online: 3,
        },
        {
          type: GROUP_RPC_RESULT_FRAME,
          id: "g1",
          ok: true,
          result: { watching: EXAMPLE_CHANNEL_ID },
        },
        {
          type: GROUP_BATCH_FRAME,
          messages: [EXAMPLE_GROUP_MESSAGE],
          heads: [{ channelId: EXAMPLE_CHANNEL_ID, lastSeq: 42 }],
        },
        {
          type: GROUP_RPC_RESULT_FRAME,
          id: "g2",
          ok: true,
          result: { message: EXAMPLE_GROUP_MESSAGE },
        },
        { type: GROUP_ONLINE_FRAME, online: 4 },
      ],
    },
    {
      name: "slow mode, pin, revoked",
      clientMessages: [
        {
          type: GROUP_RPC_FRAME,
          id: "g3",
          method: "pin",
          params: { channelId: EXAMPLE_CHANNEL_ID, seq: 42 },
        },
      ],
      serverMessages: [
        {
          type: GROUP_RPC_RESULT_FRAME,
          id: "g2",
          ok: false,
          error: "SLOW_MODE",
          retryAfterSeconds: 12,
        },
        { type: GROUP_PINS_FRAME, channelId: EXAMPLE_CHANNEL_ID, pins: [EXAMPLE_GROUP_PIN] },
        { type: GROUP_RPC_RESULT_FRAME, id: "g3", ok: true, result: { pins: [EXAMPLE_GROUP_PIN] } },
        {
          type: GROUP_MESSAGE_CHANGE_FRAME,
          channelId: EXAMPLE_CHANNEL_ID,
          messages: [EXAMPLE_GROUP_MESSAGE],
        },
        { type: GROUP_PROFILE_FRAME },
        { type: GROUP_REVOKED_FRAME, reason: "kicked" },
      ],
    },
  ],
});

/** 服务端帧按 `type` 对应的 schema：客户端据此逐帧宽松解析，不认识的 `type` 丢掉。 */
export const GROUP_SERVER_FRAME_SCHEMAS = {
  [GROUP_HELLO_FRAME]: groupHelloFrameSchema,
  [GROUP_BATCH_FRAME]: groupBatchFrameSchema,
  [GROUP_ONLINE_FRAME]: groupOnlineFrameSchema,
  [GROUP_MESSAGE_CHANGE_FRAME]: groupMessageChangeFrameSchema,
  [GROUP_PINS_FRAME]: groupPinsFrameSchema,
  [GROUP_REVOKED_FRAME]: groupRevokedFrameSchema,
  [GROUP_NOTICE_FRAME]: groupNoticeFrameSchema,
  [GROUP_PROFILE_FRAME]: groupProfileFrameSchema,
  [GROUP_RPC_RESULT_FRAME]: groupRpcResultFrameSchema,
} as const;
