import type { WebSocketHandlers, WebSockets } from "agents/websockets";

import { BOT_WS_CLOSE } from "@sigla/bot/server";
import type { UserSessionVerifier } from "@sigla/users/server";

import { mergeConnectionState } from "./connectionState";
import { isDesktopNodeConnection } from "./desktopNodes";

export const SESSION_REFERENCE_HEADER = "x-sigla-session-reference";
type Connection = Parameters<NonNullable<WebSocketHandlers["onConnect"]>>[0];

interface ConnectionSession {
  readonly sessionId: string;
  /** 建连时向 server 验过会话；未验过（或验证中）的连接不收广播。 */
  readonly sessionVerified: boolean;
}

function sessionOf(connection: Connection): ConnectionSession | null {
  const state = connection.state;
  if (
    typeof state !== "object" ||
    state === null ||
    !("sessionId" in state) ||
    typeof state.sessionId !== "string"
  )
    return null;
  return {
    sessionId: state.sessionId,
    sessionVerified: "sessionVerified" in state && state.sessionVerified === true,
  };
}

async function withinDeadline<T>(operation: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("Session verification timed out")), 5_000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 聊天连接的会话闸（SIGLA-1906，ADR-0310）：撤销由 server 推送（`closeSessions`）立即生效，不再周期续租——空闲连接不唤醒 DO。
 * 推送丢了的兜底：每条客户端消息进来都向 server 直查一次会话（`admit`），失效即断。
 * 桌面节点连接不归这里管（父会话由下发前复验 + 5 分钟批量巡检管，ADR-0262 §4）。
 */
export class SessionConnections {
  private readonly deps: {
    readonly sockets: WebSockets;
    readonly server: UserSessionVerifier;
    readonly userId: () => string;
  };

  constructor(deps: SessionConnections["deps"]) {
    this.deps = deps;
  }

  /**
   * 建连：先把会话标识记到连接上（验证途中到达的撤销推送也能按会话找到它），再验一次会话，通过才收广播。
   * 升级前已验过一次；这里再验，补上「升级验过 → 连接被接管」之间撤销推送扑空的窗口。
   */
  async connected(connection: Connection, request: Request): Promise<boolean> {
    const sessionId = request.headers.get(SESSION_REFERENCE_HEADER);
    if (!sessionId) {
      connection.close(BOT_WS_CLOSE.sessionInvalid, "SESSION_INVALID");
      return false;
    }
    mergeConnectionState(connection, { sessionId, sessionVerified: false });
    if (!(await this.verify(connection, sessionId))) return false;
    mergeConnectionState(connection, { sessionVerified: true });
    return true;
  }

  /** 收广播的条件：建连时验过会话。撤销后连接即被关闭，不靠这里过滤。 */
  active(connection: Connection): boolean {
    return sessionOf(connection)?.sessionVerified === true;
  }

  /** 每条客户端消息的兜底复验：直查 server、不缓存，失效 / 不可达都断开（同建连时的语义）。 */
  async admit(connection: Connection): Promise<boolean> {
    const session = sessionOf(connection);
    if (session === null) {
      connection.close(BOT_WS_CLOSE.sessionInvalid, "SESSION_INVALID");
      return false;
    }
    return this.verify(connection, session.sessionId);
  }

  /** server 推送的撤销：关掉挂在这些会话上的聊天连接；回关掉的条数。 */
  closeBySession(sessionIds: readonly string[]): number {
    const ended = new Set(sessionIds);
    let closed = 0;
    for (const connection of this.deps.sockets.getConnections()) {
      if (isDesktopNodeConnection(connection)) continue;
      const session = sessionOf(connection);
      if (session === null || !ended.has(session.sessionId)) continue;
      connection.close(BOT_WS_CLOSE.sessionInvalid, "SESSION_INVALID");
      closed += 1;
    }
    return closed;
  }

  private async verify(connection: Connection, sessionId: string): Promise<boolean> {
    try {
      const valid = await withinDeadline(
        this.deps.server.verifySessionReference?.(this.deps.userId(), sessionId) ??
          Promise.reject(new Error("Session service unavailable")),
      );
      if (valid) return true;
      connection.close(BOT_WS_CLOSE.sessionInvalid, "SESSION_INVALID");
    } catch {
      connection.close(1013, "SESSION_SERVICE_UNAVAILABLE");
    }
    return false;
  }
}
