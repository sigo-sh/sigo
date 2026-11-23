import { z } from "zod";

import { defineSocket } from "@sigla/contract-kit";

import { BOT_API_BASE } from "./base";

/**
 * 客户端帧的信封：只认 `type` 判别（SDK 还会发续流请求 / 确认等本仓库不处理的帧，不在这里枚举），体随 SDK 协议、原样保留
 *（looseObject）。本仓库自己拦截处理的帧名见 `CHAT_FRAME`。
 */
const chatClientFrame = z.looseObject({ type: z.string().min(1), id: z.string().optional() });

/** 服务端帧的信封（宽进）：`type` 不限，未知的客户端丢掉。 */
const serverFrame = z.object({ type: z.string() });

/**
 * apps/bot 的 WebSocket（ADR-0319 §1）：一条握手路径 `/v1/ws`，按查询参数分两种连接——`?bot=&ticket=` 是聊天（Think / agents SDK
 * 的 chat 协议），`?node=&ticket=` 是桌面节点（SIGLA-2245）。ticket 由 `POST /v1/ws-ticket`（聊天）或节点签名换来，一次性、走查询串；
 * 长 token 永不进 URL。凭据与版本是传输关注点，不进描述符。
 *
 * 聊天帧按信封描述（`type` 判别）：帧体是 agents SDK 的协议（`agents` 锁精确版本，升级随 AgentRuntime port 回归核对，不在契约里
 * 抄第二份）。桌面节点帧逐字段描述（`desktopNodeFrames`，SIG-228）。服务端帧宽进（客户端剥掉不认识的字段）。
 */
export const BOT_SOCKET_PATH = `${BOT_API_BASE}/ws`;

/** Think chat 协议帧名（agents SDK 的 `CHAT_MESSAGE_TYPES`，SDK 未公开导出）：两端都只经这里引用。 */
export const CHAT_FRAME = {
  request: "cf_agent_use_chat_request",
  response: "cf_agent_use_chat_response",
  messages: "cf_agent_chat_messages",
  clear: "cf_agent_chat_clear",
  toolResult: "cf_agent_tool_result",
  toolApproval: "cf_agent_tool_approval",
  /** `useAgent` 的 RPC 帧（`MessageType.RPC`）：请求 `{ type, id, method, args }`，响应 `{ type, id, success, done?, result? | error? }`。 */
  rpc: "rpc",
} as const;

export const botChatSocket = defineSocket({
  path: BOT_SOCKET_PATH,
  clientMessage: chatClientFrame,
  serverMessage: serverFrame,
  examples: [
    {
      name: "send a message, receive the done frame",
      clientMessages: [
        {
          type: CHAT_FRAME.request,
          id: "req-1",
          init: { method: "POST", body: '{"messages":[],"sessionToken":"<bearer>"}' },
        },
      ],
      serverMessages: [{ type: CHAT_FRAME.messages }, { type: CHAT_FRAME.response }],
    },
    {
      name: "load older messages over rpc",
      clientMessages: [{ type: CHAT_FRAME.rpc, id: "rpc-1", method: "loadOlder", args: [] }],
      serverMessages: [{ type: CHAT_FRAME.rpc }],
    },
  ],
});
