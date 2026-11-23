import type { CapabilityWebSocketUpgradeContext, DurableObjectCapability } from "agents/lifecycle";
import type { WebSocketHandlers, WebSockets } from "agents/websockets";

import { isDesktopNodeConnection } from "./desktopNodes";
import { SESSION_REFERENCE_HEADER, type SessionConnections } from "./sessionConnections";

/** Worker → DO 转交 ticket 原文的内部头（客户端的 `?ticket=` 在 Worker 处剥掉）。 */
export const WS_TICKET_HEADER = "x-sigla-ws-ticket";

type Connection = Parameters<NonNullable<WebSocketHandlers["onConnect"]>>[0];

export interface BotRouterDeps {
  readonly webSockets: WebSockets;
  /** 原子消费一次性 ticket，回绑定的 bot_id；不存在 / 过期 / 已用 → null。 */
  consumeTicket(ticket: string): Promise<{ botId: string; sessionId: string | null } | null>;
  verifySession(sessionId: string): Promise<boolean>;
  readonly sessions: SessionConnections;
  botExists(botId: string): boolean;
  /**
   * 每条客户端连接建立时调用（更新 `owner.last_connected_at`、记下未读分界后把该 bot 标已读）；早于该 bot handler 的
   * `onConnect`（connect 快照要带上未读分界）。
   */
  onConnected(botId: string, connection: Connection): void;
  /** 某 bot 的连接 handler（该 bot 的 `ThinkChat`，外面包一层会话 / 凭证闸）。 */
  handlerFor(botId: string): WebSocketHandlers;
  /**
   * 桌面节点连接（SIGLA-2245，ADR-0262）：`?node=&ticket=` 的升级前校验（一次性节点 ticket、绑定节点 = `?node=`、仍是
   * `active`），以及连上后的 handler。节点连接不归聊天的会话闸管（父会话另由下发前复验 + 5 分钟巡检管）。
   */
  readonly desktopNodes: {
    admit(nodeId: string, ticket: string): Promise<boolean>;
    readonly handlers: WebSocketHandlers;
  };
}

/** 连接所属 bot = 升级 URL 的 `?bot=`（升级时已与 ticket 绑定的 bot 比对过）。 */
export function botOfConnection(connection: Connection): string | null {
  return connection.uri ? new URL(connection.uri).searchParams.get("bot") : null;
}

/**
 * 所有者 DO 内的 WS 入口（ADR-0188 §4 / SIGLA-1615 FINDINGS-harness）：
 * - 升级前按 `?bot=&ticket=` 校验：ticket 一次性、≤ 60 s、绑定的 bot 必须等于 `?bot=` 且仍属本所有者，
 *   任一不满足即拒绝；通过则交给 `WebSockets`（catch-all）接管连接。
 * - 连上后在 `WebSockets` 上只装一套 handler，按连接 `?bot=` 分发给各 bot 的 handler——
 *   `ThinkChat` 一实例绑一 session 且对所有连接响应，直接挂多个会抢答。
 */
export class BotRouter implements DurableObjectCapability {
  readonly claims = "selective";
  private readonly deps: BotRouterDeps;
  private readonly handlers = new Map<string, WebSocketHandlers>();

  constructor(deps: BotRouterDeps) {
    this.deps = deps;
    const nodes = deps.desktopNodes.handlers;
    deps.webSockets.use({
      onConnect: async (connection, ctx) => {
        if (isDesktopNodeConnection(connection)) return nodes.onConnect?.(connection, ctx);
        if (!(await deps.sessions.connected(connection, ctx.request))) return;
        const bot = botOfConnection(connection);
        if (bot) deps.onConnected(bot, connection);
        return this.pick(connection)?.onConnect?.(connection, ctx);
      },
      onMessage: async (connection, message) => {
        if (isDesktopNodeConnection(connection)) {
          await nodes.onMessage?.(connection, message);
          return true;
        }
        return (await deps.sessions.admit(connection))
          ? (this.pick(connection)?.onMessage?.(connection, message) ?? false)
          : true;
      },
      onClose: async (connection, code, reason, wasClean) => {
        if (isDesktopNodeConnection(connection))
          return nodes.onClose?.(connection, code, reason, wasClean);
        return this.pick(connection)?.onClose?.(connection, code, reason, wasClean);
      },
      onError: (connection, error) =>
        isDesktopNodeConnection(connection)
          ? nodes.onError?.(connection, error)
          : this.pick(connection)?.onError?.(connection, error),
    });
  }

  async onWebSocketUpgrade({
    request,
  }: CapabilityWebSocketUpgradeContext): Promise<Response | undefined> {
    const node = new URL(request.url).searchParams.get("node");
    if (node !== null) return this.upgradeDesktopNode(request, node);
    const bot = new URL(request.url).searchParams.get("bot");
    const ticket = request.headers.get(WS_TICKET_HEADER);
    if (!bot || !ticket) return reject(400, "TICKET_REQUIRED");
    const ticketBot = await this.deps.consumeTicket(ticket);
    if (ticketBot === null) return reject(401, "TICKET_INVALID");
    if (ticketBot.botId !== bot || !this.deps.botExists(bot)) return reject(403, "BOT_FORBIDDEN");
    if (!ticketBot.sessionId) return reject(401, "SESSION_INVALID");
    try {
      if (!(await this.deps.verifySession(ticketBot.sessionId)))
        return reject(401, "SESSION_INVALID");
    } catch {
      return reject(503, "SESSION_SERVICE_UNAVAILABLE");
    }
    // 跨 Worker 的请求头不可变；克隆后只交给 SDK 升级，不把会话标识放进客户端 URI。
    const upgrade = new Request(request);
    upgrade.headers.set(SESSION_REFERENCE_HEADER, ticketBot.sessionId);
    return this.deps.webSockets.onWebSocketUpgrade({ request: upgrade });
  }

  /** 节点连接：一次性节点 ticket 绑定的节点必须等于 `?node=`；连上后 tag 由 `WebSockets` 的 `getConnectionTags` 打。 */
  private async upgradeDesktopNode(
    request: Request,
    nodeId: string,
  ): Promise<Response | undefined> {
    const ticket = request.headers.get(WS_TICKET_HEADER);
    if (!ticket) return reject(400, "TICKET_REQUIRED");
    if (!(await this.deps.desktopNodes.admit(nodeId, ticket))) return reject(401, "TICKET_INVALID");
    return this.deps.webSockets.onWebSocketUpgrade({ request });
  }

  /**
   * 服务端派活前挂上该 bot 的 handler（SIGLA-1660）：休眠唤醒后 handler 表为空，连接上没有新帧就不会懒挂，
   * 这时由 alarm 拉起的 routine Run 没人往在连的客户端广播。
   */
  attach(botId: string): void {
    this.handlerOf(botId);
  }

  /** bot 被删：丢掉它的 handler，之后同名连接（不会再有）不再分发给旧实例。 */
  forget(botId: string): void {
    this.handlers.delete(botId);
  }

  /** 冷启 / 休眠唤醒后 handler 表为空：按连接的 bot 懒挂。 */
  private pick(connection: Connection): WebSocketHandlers | undefined {
    const bot = botOfConnection(connection);
    return bot ? this.handlerOf(bot) : undefined;
  }

  private handlerOf(botId: string): WebSocketHandlers {
    let handler = this.handlers.get(botId);
    if (!handler) {
      handler = this.deps.handlerFor(botId);
      this.handlers.set(botId, handler);
    }
    return handler;
  }
}

function reject(status: number, error: string): Response {
  return Response.json({ error }, { status });
}
