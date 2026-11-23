import { defineSocket } from "@sigla/contract-kit";

import { API_BASE } from "./base";
import { DesktopNodeDownFrameSchema, DesktopNodeUpFrameSchema } from "./desktopNodeFrames";

/**
 * 桌面节点连接（SIGLA-2245）：帧逐字段描述（`desktopNodeFrames`，SIG-228）。节点 → bot 的帧是节点的输入（bot 按 schema 解析，未知
 * `type` 拒收）；bot → 节点的帧宽进。心跳是文本 `"ping"` / `"pong"`（DO 自动应答），不是 JSON 帧，不在这里。
 */
/** 节点连接的握手路径：与聊天同一条 `/v1/ws`（`?node=&ticket=` 区分，见 `@sigla/bot/contract` 的 `BOT_SOCKET_PATH`）。 */
export const DESKTOP_NODE_SOCKET_PATH = `${API_BASE}/ws`;

export const desktopNodeSocket = defineSocket({
  path: DESKTOP_NODE_SOCKET_PATH,
  clientMessage: DesktopNodeUpFrameSchema,
  serverMessage: DesktopNodeDownFrameSchema,
  examples: [
    {
      name: "node says hello, bot dispatches, node reports the result",
      clientMessages: [
        {
          type: "hello",
          appVersion: "1.4.0",
          mirror: { enabled: true, trusted: false, approvers: [], capabilities: { browser: true } },
          inflight: [],
          background: [],
        },
        { type: "accepted", actionId: "action-1" },
        { type: "result", actionId: "action-1", status: "ok", output: { text: "done" } },
      ],
      serverMessages: [
        {
          type: "dispatch",
          actionId: "action-1",
          toolCallId: "call-1",
          deadline: "2026-11-20T00:01:00.000Z",
          action: { kind: "read_page" },
        },
      ],
    },
  ],
});

/** 节点 → bot 的帧 `type`（`desktopNodeProtocol.test.ts` 对照两边一致）。 */
export const DESKTOP_NODE_UP_FRAME_TYPES = DesktopNodeUpFrameSchema.options.map(
  (option) => option.shape.type.value,
);
