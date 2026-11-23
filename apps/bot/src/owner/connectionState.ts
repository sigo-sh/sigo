import type { WebSocketHandlers } from "agents/websockets";

type Connection = Parameters<NonNullable<WebSocketHandlers["onConnect"]>>[0];

/**
 * 连接 state 一律合并写：上面挂着几个切面（会话标识、线程增量同步的游标 / 未读分界 `threadSync.ts`、桌面节点的身份与版本
 * `desktopNodes.ts`），整体覆盖会互相抹掉。
 */
export function mergeConnectionState(connection: Connection, patch: Record<string, unknown>): void {
  connection.setState((previous: unknown) => ({
    ...(typeof previous === "object" && previous !== null ? previous : {}),
    ...patch,
  }));
}
