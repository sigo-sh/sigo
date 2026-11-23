import { z } from "zod";

import { defineEndpoint, defineSocket } from "@sigla/contract-kit";

import {
  DM_ENTRY_MODE_VALUES,
  DM_POLICY_VALUES,
  GROUP_INVITE_POLICY_VALUES,
  idParam,
  reportReasonSchema,
  reportStatusSchema,
  SOCIAL_API_BASE,
  timeSchema,
  unknownServerFrameSchema,
  userIdParam,
} from "./base";
import { dmCardInputSchema, EXAMPLE_MARKET_CARD } from "./card";
import {
  CHANNEL_DELTA_FRAME,
  CHANNEL_SYNC_FRAME,
  channelDeltaFrameSchema,
  channelLoadOlderResultSchema,
  channelMessageViewSchema,
  channelSyncFrameSchema,
  dmEntityInputSchema,
  EXAMPLE_CHANNEL_MESSAGE,
} from "./channelSync";

/**
 * 私信（ADR-0252 §16 / §19，SIGLA-2134）：HTTP 入口、会话 WS 的帧与 RPC。凭据（`sigla.bearer` 子协议）与版本
 * （`sigla_app` 查询参数）是传输关注点，不进描述符。
 */

const EXAMPLE_PEER = "7a2e4b1c-9d3f-4e5a-8b6c-1d2e3f4a5b6c";
const EXAMPLE_CONVERSATION = "dm_k7q2m4x2p3v6n6c2t5w2z2y4r3b3d7f2k7q2m4x2p3v6n6c2abcd";
const EXAMPLE_MESSAGE_ID = "01JD8Z6Q4M2N7P9R3S5T7V9X1Y";

export const dmEntryModeSchema = z.enum(DM_ENTRY_MODE_VALUES);
/** 我在会话里的发送模式：request = 对方还没接受，我的消息作为请求送达。 */
export const dmSendModeSchema = z.enum(["direct", "request"]);

// ── HTTP ──

/** `GET /dm/availability?peer=`：无副作用（个人页 Message 按钮）。 */
export const dmAvailabilityEndpoint = defineEndpoint({
  method: "GET",
  path: `${SOCIAL_API_BASE}/dm/availability`,
  request: z.strictObject({ peer: userIdParam }),
  response: z.object({ mode: dmEntryModeSchema }),
  errors: [],
  examples: [
    { name: "can message directly", request: { peer: EXAMPLE_PEER }, response: { mode: "direct" } },
  ],
});

/**
 * `POST /dm/open { peer }`：判定 + 幂等 get-or-create。拒绝码：`DM_UNAVAILABLE`（403，不说明原因）、
 * `DM_REQUEST_GATE`（403，发请求门槛未满）、`DM_REQUEST_LIMIT`（429，今日额度用尽）、`DM_TERMS_REQUIRED`（403，先同意社区规则）。
 */
export const dmOpenEndpoint = defineEndpoint({
  method: "POST",
  path: `${SOCIAL_API_BASE}/dm/open`,
  request: z.strictObject({ peer: userIdParam }),
  response: z.object({
    conversationId: z.string(),
    peerId: z.string(),
    mode: dmSendModeSchema,
    /** 只读会话（SIGLA-2141）：对方已注销。 */
    readOnly: z.boolean(),
    /** 双方同在某一个群（SIGLA-2304）：消息请求卡显示固定安全提示。 */
    sharedGroup: z.exactOptional(z.boolean()),
  }),
  errors: ["DM_UNAVAILABLE", "DM_REQUEST_GATE", "DM_REQUEST_LIMIT", "DM_TERMS_REQUIRED"],
  examples: [
    {
      name: "existing accepted conversation",
      request: { peer: EXAMPLE_PEER },
      response: {
        conversationId: EXAMPLE_CONVERSATION,
        peerId: EXAMPLE_PEER,
        mode: "direct",
        readOnly: false,
        sharedGroup: true,
      },
    },
  ],
});

export const socialSettingsViewSchema = z.object({
  dmPolicy: z.enum(DM_POLICY_VALUES),
  readReceipts: z.boolean(),
  dmPushPreview: z.boolean(),
  groupInvitePolicy: z.enum(GROUP_INVITE_POLICY_VALUES),
});

const EXAMPLE_SETTINGS = {
  dmPolicy: "everyone",
  readReceipts: true,
  dmPushPreview: true,
  groupInvitePolicy: "following",
} as const;

/** 社交设置（ADR-0252 §5 / §21）。 */
export const socialSettingsEndpoint = defineEndpoint({
  method: "GET",
  path: `${SOCIAL_API_BASE}/settings`,
  request: z.strictObject({}),
  response: socialSettingsViewSchema,
  errors: [],
  examples: [{ name: "defaults", request: {}, response: EXAMPLE_SETTINGS }],
});

/** 只改本次传的项（至少一项）；改已读回执对已有会话回溯生效。 */
export const updateSocialSettingsEndpoint = defineEndpoint({
  method: "PATCH",
  path: `${SOCIAL_API_BASE}/settings`,
  request: z.strictObject({
    dmPolicy: z.exactOptional(z.enum(DM_POLICY_VALUES)),
    groupInvitePolicy: z.exactOptional(z.enum(GROUP_INVITE_POLICY_VALUES)),
    readReceipts: z.exactOptional(z.boolean()),
    dmPushPreview: z.exactOptional(z.boolean()),
  }),
  response: socialSettingsViewSchema,
  errors: ["INVALID_SETTINGS"],
  examples: [
    {
      name: "turn off read receipts",
      request: { readReceipts: false },
      response: { ...EXAMPLE_SETTINGS, readReceipts: false },
    },
  ],
});

export const dmTermsStateSchema = z.object({
  accepted: z.boolean(),
  acceptedAt: timeSchema.nullable(),
});

/** 社区规则同意状态（App Store 1.2，SIGLA-2147）。 */
export const dmTermsEndpoint = defineEndpoint({
  method: "GET",
  path: `${SOCIAL_API_BASE}/dm/terms`,
  request: z.strictObject({}),
  response: dmTermsStateSchema,
  errors: [],
  examples: [
    { name: "not yet accepted", request: {}, response: { accepted: false, acceptedAt: null } },
  ],
});

/** 同意一次（幂等）。 */
export const acceptDmTermsEndpoint = defineEndpoint({
  method: "POST",
  path: `${SOCIAL_API_BASE}/dm/terms`,
  request: z.strictObject({}),
  response: dmTermsStateSchema,
  errors: [],
  examples: [
    {
      name: "accepted",
      request: {},
      response: { accepted: true, acceptedAt: "2026-11-20T08:00:00.000Z" },
    },
  ],
});

const reportBody = {
  reason: reportReasonSchema,
  detail: z.exactOptional(z.string().min(1).max(500)),
};

/** 举报回执：同一举报人对同一目标重复提交回首次那条（`duplicate = true`）。 */
export const reportReceiptSchema = z.object({
  reportId: z.string(),
  status: reportStatusSchema,
  duplicate: z.exactOptional(z.boolean()),
});

/** 举报一条私信（SIGLA-2147）：非成员 / 已撤回同一个 404，不泄露会话是否存在。 */
export const reportDmMessageEndpoint = defineEndpoint({
  method: "POST",
  path: `${SOCIAL_API_BASE}/dm/:conversationId/messages/:messageId/report`,
  request: z.strictObject({ conversationId: idParam, messageId: idParam, ...reportBody }),
  response: reportReceiptSchema,
  status: 201,
  errors: ["MESSAGE_NOT_FOUND", "INVALID_REPORT", "REPORT_LIMIT"],
  examples: [
    {
      name: "first report",
      request: {
        conversationId: EXAMPLE_CONVERSATION,
        messageId: EXAMPLE_MESSAGE_ID,
        reason: "scam",
        detail: "asks for seed phrase",
      },
      response: { reportId: "01JD8Z7A1B2C3D4E5F6G7H8J9K", status: "open", duplicate: false },
    },
  ],
});

/** 举报一个账户（SIGLA-2148）：对方不存在 / 已注销 / 举报自己 → 404。 */
export const reportDmUserEndpoint = defineEndpoint({
  method: "POST",
  path: `${SOCIAL_API_BASE}/dm/users/:userId/report`,
  request: z.strictObject({ userId: userIdParam, ...reportBody }),
  response: reportReceiptSchema,
  status: 201,
  errors: ["USER_NOT_FOUND", "REPORT_LIMIT"],
  examples: [
    {
      name: "duplicate report returns the first one",
      request: { userId: EXAMPLE_PEER, reason: "spam" },
      response: { reportId: "01JD8Z7A1B2C3D4E5F6G7H8J9K", status: "open", duplicate: true },
    },
  ],
});

/** 我的屏蔽列表（SIGLA-2306）：只回 ID。 */
export const myBlocksEndpoint = defineEndpoint({
  method: "GET",
  path: `${SOCIAL_API_BASE}/me/blocks`,
  request: z.strictObject({}),
  response: z.object({ userIds: z.array(z.string()) }),
  errors: [],
  examples: [{ name: "one blocked", request: {}, response: { userIds: [EXAMPLE_PEER] } }],
});

/**
 * 图片上传（`POST /dm/:conversationId/media?width=&height=`，body = 图片字节）的回包：一次性票据，随消息发送。
 * 请求体是字节、不是 JSON，故不是端点描述符（`mountEndpoint` 只挂 JSON 端点）；回包形状两端共用这里。
 */
export const dmMediaUploadResponseSchema = z.object({
  token: z.string(),
  expiresAt: timeSchema,
});

/** 私信图片读路径（`GET` 回图片字节，会话 Bearer）。 */
export function dmMediaPath(conversationId: string, messageId: string, position: number): string {
  return `${SOCIAL_API_BASE}/dm/${encodeURIComponent(conversationId)}/media/${encodeURIComponent(messageId)}/${position}`;
}

/** 私信图片上传路径。 */
export function dmMediaUploadPath(conversationId: string): string {
  return `${SOCIAL_API_BASE}/dm/${encodeURIComponent(conversationId)}/media`;
}

// ── 会话 WS ──

export const DM_SOCKET_PATH = `${SOCIAL_API_BASE}/dm/:conversationId/socket`;

/** 会话 WS 握手路径（`?since=<lastMessageId>.<version>` 续传）。 */
export function dmSocketPath(conversationId: string): string {
  return `${SOCIAL_API_BASE}/dm/${encodeURIComponent(conversationId)}/socket`;
}

export const DM_RPC_FRAME = "sigla_dm_rpc";
export const DM_RPC_RESULT_FRAME = "sigla_dm_rpc_result";
export const DM_MEMBERS_FRAME = "sigla_dm_members";
export const DM_READ_FRAME = "sigla_dm_read";
export const DM_TYPING_FRAME = "sigla_dm_typing";

export const DM_RPC_ERROR_VALUES = [
  "BAD_REQUEST",
  "RATE_LIMITED",
  "NOT_MEMBER",
  "BLOCKED",
  "PEER_DEACTIVATED",
  "INVALID_BODY",
  "MESSAGE_ID_CONFLICT",
  "CURSOR_LOST",
  "REQUEST_PENDING",
  "NOT_REQUEST",
  "MESSAGE_NOT_FOUND",
  "NOT_SENDER",
  "EDIT_WINDOW_CLOSED",
  "UNSEND_WINDOW_CLOSED",
  "INVALID_EMOJI",
  "INVALID_ATTACHMENT",
  "INVALID_CARD",
  "CARD_NOT_PUBLISHED",
  "SECRET_IN_MESSAGE",
  "DM_SUSPENDED",
  "INTERNAL_ERROR",
] as const;

// 序号的取值范围由会话 DO 判（不存在 = MESSAGE_NOT_FOUND），这里只管类型。
const seqParam = z.number().int();

/** 会话 WS RPC 各方法的入参（客户端输入，严格）。 */
export const dmRpcParams = {
  send: z.strictObject({
    messageId: z.string().min(1).max(64),
    body: z.string(),
    replyToSeq: z.exactOptional(seqParam),
    attachments: z.exactOptional(
      z.array(z.strictObject({ token: z.string().min(1).max(256) })).max(4),
    ),
    card: z.exactOptional(dmCardInputSchema),
    /** 输入框产出的 mention / cashtag（ADR-0365 §6，SIG-249）；外链由服务端识别后补齐。 */
    entities: z.exactOptional(z.array(dmEntityInputSchema).max(50)),
  }),
  loadOlder: z.strictObject({
    beforeSeq: z.number().int(),
    limit: z.exactOptional(z.number().int()),
  }),
  markRead: z.strictObject({ seq: z.number().int() }),
  typing: z.strictObject({ typing: z.boolean() }),
  acceptRequest: z.strictObject({}),
  deleteRequest: z.strictObject({}),
  edit: z.strictObject({
    seq: seqParam,
    body: z.string(),
    /** 编辑后的 entity（SIG-249）：缺省 = 只按新正文重算外链，mention / cashtag 丢弃。 */
    entities: z.exactOptional(z.array(dmEntityInputSchema).max(50)),
  }),
  unsend: z.strictObject({ seq: seqParam }),
  react: z.strictObject({ seq: seqParam, emoji: z.string(), active: z.boolean() }),
} as const;

export type DmRpcMethodName = keyof typeof dmRpcParams;
export const DM_RPC_METHOD_VALUES = Object.keys(dmRpcParams) as readonly DmRpcMethodName[];

const messageResult = z.object({ message: channelMessageViewSchema });

/** 会话 WS RPC 各方法成功时的 `result`（宽进）。 */
export const dmRpcResults = {
  send: messageResult,
  loadOlder: channelLoadOlderResultSchema,
  markRead: z.object({}),
  typing: z.object({}),
  acceptRequest: z.object({}),
  deleteRequest: z.object({}),
  edit: messageResult,
  unsend: messageResult,
  react: messageResult,
} as const satisfies Record<DmRpcMethodName, z.ZodType>;

const rpcId = z.string().min(1).max(64);

function rpcFrame<const M extends DmRpcMethodName>(method: M) {
  return z.strictObject({
    type: z.literal(DM_RPC_FRAME),
    id: rpcId,
    method: z.literal(method),
    params: dmRpcParams[method],
  });
}

/** 客户端 → 会话 DO 的 RPC 帧。 */
export const dmClientFrameSchema = z.discriminatedUnion("method", [
  rpcFrame("send"),
  rpcFrame("loadOlder"),
  rpcFrame("markRead"),
  rpcFrame("typing"),
  rpcFrame("acceptRequest"),
  rpcFrame("deleteRequest"),
  rpcFrame("edit"),
  rpcFrame("unsend"),
  rpcFrame("react"),
]);

export const dmMemberStatusSchema = z.enum(["request", "accepted"]);

export const dmMembersFrameSchema = z.object({
  type: z.literal(DM_MEMBERS_FRAME),
  self: dmMemberStatusSchema,
  peer: dmMemberStatusSchema,
});

export const dmReadFrameSchema = z.object({
  type: z.literal(DM_READ_FRAME),
  userId: z.string(),
  seq: z.number().int(),
  at: timeSchema.nullable(),
  visible: z.boolean(),
});

export const dmTypingFrameSchema = z.object({
  type: z.literal(DM_TYPING_FRAME),
  userId: z.string(),
  typing: z.boolean(),
  expiresAt: timeSchema.nullable(),
});

/** RPC 结果帧：`result` 的形状按方法查 `dmRpcResults`（帧里不带方法名，调用方按请求号对回去）。 */
export const dmRpcResultFrameSchema = z.discriminatedUnion("ok", [
  z.object({
    type: z.literal(DM_RPC_RESULT_FRAME),
    id: z.string(),
    ok: z.literal(true),
    result: z.unknown(),
  }),
  z.object({
    type: z.literal(DM_RPC_RESULT_FRAME),
    id: z.string(),
    ok: z.literal(false),
    error: z.enum(DM_RPC_ERROR_VALUES),
  }),
]);

/** 会话 DO → 客户端的帧（按 `type` 分派，客户端丢掉不认识的 `type`）。 */
export const dmServerFrameSchema = z.union([
  channelSyncFrameSchema,
  channelDeltaFrameSchema,
  dmMembersFrameSchema,
  dmReadFrameSchema,
  dmTypingFrameSchema,
  dmRpcResultFrameSchema,
  // 后加的帧类型：老客户端按 `type` 丢掉（宽进，兼容测试据此放行新帧）。
  unknownServerFrameSchema,
]);

export const dmConversationSocket = defineSocket({
  path: DM_SOCKET_PATH,
  clientMessage: dmClientFrameSchema,
  serverMessage: dmServerFrameSchema,
  examples: [
    {
      name: "connect, send a card, peer reads",
      clientMessages: [
        {
          type: DM_RPC_FRAME,
          id: "c1",
          method: "send",
          params: { messageId: EXAMPLE_MESSAGE_ID, body: "", card: EXAMPLE_MARKET_CARD },
        },
        { type: DM_RPC_FRAME, id: "c2", method: "markRead", params: { seq: 12 } },
      ],
      serverMessages: [
        { type: DM_MEMBERS_FRAME, self: "accepted", peer: "accepted" },
        {
          type: CHANNEL_SYNC_FRAME,
          mode: "reset",
          messages: [EXAMPLE_CHANNEL_MESSAGE],
          version: 40,
          hasOlder: false,
          readBoundary: 11,
        },
        {
          type: DM_RPC_RESULT_FRAME,
          id: "c1",
          ok: true,
          result: { message: EXAMPLE_CHANNEL_MESSAGE },
        },
        { type: CHANNEL_DELTA_FRAME, messages: [EXAMPLE_CHANNEL_MESSAGE], version: 41 },
        {
          type: DM_READ_FRAME,
          userId: EXAMPLE_PEER,
          seq: 12,
          at: "2026-11-20T08:00:05.000Z",
          visible: true,
        },
      ],
    },
    {
      name: "typing, then edit window closed",
      clientMessages: [
        { type: DM_RPC_FRAME, id: "c3", method: "typing", params: { typing: true } },
        { type: DM_RPC_FRAME, id: "c4", method: "edit", params: { seq: 3, body: "fixed" } },
      ],
      serverMessages: [
        {
          type: DM_TYPING_FRAME,
          userId: EXAMPLE_PEER,
          typing: true,
          expiresAt: "2026-11-20T08:00:30.000Z",
        },
        { type: DM_RPC_RESULT_FRAME, id: "c4", ok: false, error: "EDIT_WINDOW_CLOSED" },
      ],
    },
  ],
});
