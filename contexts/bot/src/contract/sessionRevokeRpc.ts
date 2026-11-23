import { z } from "zod";

import { defineRpc, rpcMethod } from "@sigla/contract-kit";

/**
 * apps/bot 的命名入口 `SessionRevokeRpc`（SIGLA-1906，ADR-0310：server → bot）的线上契约。apps/server 在登出 / 撤会话 / 撤设备 /
 * 配对顶替结束会话后推过来，bot 按所有者关掉挂在这些会话上的聊天连接。推送只为「立即生效」，丢了也不放行（每条用户消息进来时
 * bot 仍向 server 兜底复验）。入参出参宽进（ADR-0319 §4）：多出来的字段剥掉不拒，新增字段必须可缺省。
 */

const EXAMPLE_USER = "7a2e4b1c-9d3f-4e5a-8b6c-1d2e3f4a5b6c";

const EXAMPLE_SESSION = "0f8e2d6a-3b1c-4e5f-9a7b-2c4d6e8f0a1b";

export const sessionRevokeRpcContract = defineRpc({
  name: "SessionRevokeRpc",
  methods: {
    /** `sessionIds` 为空不做事；未知所有者 / 没有在连的会话也正常返回。`userId` 不是 UUID 形状 = 入参错（不为它建 DO）。 */
    closeSessions: rpcMethod({
      input: z.object({
        userId: z.uuid(),
        sessionIds: z.array(z.string().min(1).max(64)).max(100),
      }),
      output: z.undefined(),
      examples: [
        {
          name: "close one session",
          input: { userId: EXAMPLE_USER, sessionIds: [EXAMPLE_SESSION] },
          output: undefined,
        },
        {
          name: "nothing to close",
          input: { userId: EXAMPLE_USER, sessionIds: [] },
          output: undefined,
        },
      ],
    }),
  },
});

export type SessionRevokeRpcContract = typeof sessionRevokeRpcContract;
