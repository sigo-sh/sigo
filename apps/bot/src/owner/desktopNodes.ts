import type { WebSocketHandlers, WebSockets } from "agents/websockets";

import {
  desktopNodeKeyFingerprint,
  type DesktopNodeConnections,
  type DesktopNodeService,
} from "@sigla/execution-target/server";

import { mergeConnectionState } from "./connectionState";

type Connection = Parameters<NonNullable<WebSocketHandlers["onConnect"]>>[0];

/** 全部节点连接共有的 tag（与聊天连接分开，SIGLA-2219 §4.1）。 */
export const DESKTOP_NODE_TAG = "desktop-node";

export function desktopNodeTag(nodeId: string): string {
  return `node:${nodeId}`;
}

/** 节点连接 = 升级 URL 带 `?node=`（升级时已与一次性 ticket 绑定的节点比对过）。 */
export function nodeOfConnection(connection: { readonly uri: string | null }): string | null {
  return connection.uri ? new URL(connection.uri).searchParams.get("node") : null;
}

export function isDesktopNodeConnection(connection: { readonly tags: readonly string[] }): boolean {
  return connection.tags.includes(DESKTOP_NODE_TAG);
}

/** `WebSockets` 的 `getConnectionTags`：节点连接打 `desktop-node` + `node:<id>`，聊天连接不打。 */
export function connectionTagsOf(connection: { readonly uri: string | null }): string[] {
  const nodeId = nodeOfConnection(connection);
  return nodeId === null ? [] : [DESKTOP_NODE_TAG, desktopNodeTag(nodeId)];
}

/**
 * 心跳过期阈值：执行器每 20–30 s 发一次 `"ping"`（DO 自动回 `"pong"`，不唤醒），连续两拍多没动静即判离线（SIGLA-2219 §4.2）。
 * 半开连接在 Cloudflare 察觉 TCP 断开前还会留在列表里，只看 `getWebSockets` 不够。
 */
export const DESKTOP_NODE_HEARTBEAT_STALE_MS = 90_000;

interface NodeConnectionState {
  readonly nodeId: string;
  readonly keyFingerprint: string;
  readonly appVersion: string | null;
  readonly connectedAt: number;
}

function closeQuietly(connection: Connection, code: number, reason: string): void {
  try {
    connection.close(code, reason);
  } catch {
    // 已关闭的连接再 close 会抛，忽略。
  }
}

function nodeStateOf(connection: Connection): NodeConnectionState | null {
  const state = connection.state as Partial<NodeConnectionState> | null;
  return state && typeof state.nodeId === "string" && typeof state.connectedAt === "number"
    ? (state as NodeConnectionState)
    : null;
}

/**
 * 所有者 DO 内的节点通道（SIGLA-2245）：Hibernation WebSocket 上的 `DesktopNodeConnections` 实现 + 节点连接的 handler。
 * 连接 attachment 只存 `nodeId`、公钥指纹、App 版本与建连时刻（≤ 16 KB，ADR-0262 §6）；待决动作不放这里。
 */
export class DesktopNodeChannel implements DesktopNodeConnections {
  private readonly deps: {
    readonly sockets: WebSockets;
    readonly ctx: DurableObjectState;
    readonly service: () => DesktopNodeService;
    readonly publicKeyOf: (nodeId: string) => string | null;
    readonly appVersionOf: (nodeId: string) => string | null;
    /** 有节点连上：排 5 分钟巡检（幂等）。 */
    readonly armSweep: () => Promise<void>;
  };

  constructor(deps: DesktopNodeChannel["deps"]) {
    this.deps = deps;
  }

  online(nodeId: string): boolean {
    const now = Date.now();
    return this.connectionsOf(nodeId).some((connection) => {
      const state = nodeStateOf(connection);
      const lastActive = Math.max(state?.connectedAt ?? 0, this.heartbeatAt(connection));
      return now - lastActive < DESKTOP_NODE_HEARTBEAT_STALE_MS;
    });
  }

  close(nodeId: string, code: number, reason: string): boolean {
    const connections = this.connectionsOf(nodeId);
    for (const connection of connections) closeQuietly(connection, code, reason);
    return connections.length > 0;
  }

  /** 新连接顶旧连接：按建连先后（同一毫秒再比连接 id）只关更早的，两条并发握手也只会留下最新那条。 */
  closeOlder(nodeId: string, connectionId: string, code: number, reason: string): void {
    const connections = this.connectionsOf(nodeId);
    const self = connections.find((connection) => connection.id === connectionId);
    if (!self) return;
    const rank = (connection: Connection) =>
      [nodeStateOf(connection)?.connectedAt ?? 0, connection.id] as const;
    const [selfAt, selfId] = rank(self);
    for (const connection of connections) {
      const [at, id] = rank(connection);
      if (at < selfAt || (at === selfAt && id < selfId)) closeQuietly(connection, code, reason);
    }
  }

  send(nodeId: string, text: string): boolean {
    const [connection] = this.connectionsOf(nodeId);
    if (!connection) return false;
    connection.send(text);
    return true;
  }

  connected(): readonly { readonly nodeId: string; readonly appVersion: string | null }[] {
    return [...this.deps.sockets.getConnections(DESKTOP_NODE_TAG)].flatMap((connection) => {
      const state = nodeStateOf(connection);
      return state ? [{ nodeId: state.nodeId, appVersion: state.appVersion }] : [];
    });
  }

  /** 节点连接的 handler（`BotRouter` 按 tag 分流过来，不归聊天的会话闸管）。 */
  readonly handlers: Required<Pick<WebSocketHandlers, "onConnect" | "onMessage" | "onClose">> = {
    onConnect: async (connection) => {
      const nodeId = nodeOfConnection(connection);
      if (nodeId === null) return;
      // 建连时刻在任何 await 之前落定：「新连接顶旧连接」按它排先后。
      mergeConnectionState(connection, {
        nodeId,
        keyFingerprint: "",
        appVersion: this.deps.appVersionOf(nodeId),
        connectedAt: Date.now(),
      });
      const publicKey = this.deps.publicKeyOf(nodeId);
      if (publicKey !== null)
        mergeConnectionState(connection, {
          keyFingerprint: await desktopNodeKeyFingerprint(publicKey),
        });
      // 握手被拒（4005 / 4006 / 4003）的连接上之后到的帧一律不收：拒绝前发来的 hello 不能把镜像写回去。
      if (await this.deps.service().connected(nodeId, connection.id)) {
        mergeConnectionState(connection, { admitted: true });
        await this.deps.armSweep();
      }
    },
    onMessage: (connection, message) => {
      const nodeId = nodeOfConnection(connection);
      if (nodeId === null || typeof message !== "string") return;
      if ((connection.state as { admitted?: boolean } | null)?.admitted !== true) return;
      const verdict = this.deps.service().frame(nodeId, message);
      if (verdict === "rejected") {
        // 未知帧拒收：只记事件名，不记帧内容（SIGLA-1646）。
        console.warn(JSON.stringify({ event: "desktop_node_frame_rejected" }));
        return;
      }
      const appVersion = this.deps.appVersionOf(nodeId);
      if (appVersion !== nodeStateOf(connection)?.appVersion)
        mergeConnectionState(connection, { appVersion });
    },
    onClose: (connection) => {
      const nodeId = nodeOfConnection(connection);
      if (nodeId !== null) this.deps.service().closed(nodeId);
    },
  };

  private connectionsOf(nodeId: string): Connection[] {
    return [...this.deps.sockets.getConnections(desktopNodeTag(nodeId))];
  }

  private heartbeatAt(connection: Connection): number {
    try {
      return this.deps.ctx.getWebSocketAutoResponseTimestamp(connection)?.getTime() ?? 0;
    } catch {
      return 0;
    }
  }
}
