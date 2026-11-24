import { createAccountService, readAccountServiceConfig } from "@herdbeat/accounts/server";
import {
  ACCOUNT_ENVIRONMENTS_PATH,
  ENVIRONMENT_LINK_STATUS_PATH,
  isAccountKey,
  isEnvironmentKey,
  isRelayId,
  MAX_TUNNEL_FRAME,
  MAX_TUNNELS,
  RELAY_PROTOCOL,
} from "@herdbeat/relay/contract";
import {
  linkEnvironment,
  listEnvironmentLinks,
  unlinkAccountEnvironments,
} from "@herdbeat/relay/server";
import { DurableObject } from "cloudflare:workers";
import { z } from "zod";

import { handleAccountEnvironments, handleEnvironmentLinkStatus } from "./account-environments.ts";
import { openDatabase } from "./database.ts";

interface Env {
  ACCOUNT_RELAY: DurableObjectNamespace<AccountRelay>;
  DB: D1Database;
  HERDBEAT_ACCOUNTS: string;
  HERDBEAT_WEB_ORIGIN: string;
  // 账号服务（accounts context）：缺密钥或 origin 时账号路由不可用。
  BETTER_AUTH_SECRET?: string;
  HERDBEAT_SERVICE_ORIGIN?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  HERDBEAT_ENVIRONMENT_QUOTA?: string;
}

interface Accounts {
  [account: string]: { discovery: string; connector: string };
}

function readAccounts(json: string): Accounts {
  const input: unknown = JSON.parse(json);
  if (typeof input !== "object" || !input || Array.isArray(input))
    throw new Error("Invalid HERDBEAT_ACCOUNTS.");
  const keys = new Set<string>();
  const entries: [string, Accounts[string]][] = [];
  for (const [account, value] of Object.entries(input)) {
    const config: unknown = value;
    if (
      !/^[a-zA-Z0-9_-]{1,64}$/.test(account) ||
      typeof config !== "object" ||
      !config ||
      !("discovery" in config) ||
      !("connector" in config) ||
      !isAccountKey(config.discovery) ||
      !isAccountKey(config.connector) ||
      config.discovery === config.connector ||
      keys.has(config.discovery) ||
      keys.has(config.connector)
    )
      throw new Error("Invalid HERDBEAT_ACCOUNTS.");
    keys.add(config.discovery);
    keys.add(config.connector);
    entries.push([account, { discovery: config.discovery, connector: config.connector }]);
  }
  return Object.fromEntries(entries);
}

type Route =
  | { role: "discovery" }
  | { role: "browser" | "companion"; id: string }
  | { role: "tunnel"; id: string; tunnelId: string };

function matchRoute(url: URL): Route | undefined {
  if (url.pathname === "/v1/environments") return { role: "discovery" } as const;
  const [, version, collection, id, role, tunnelId, extra] = url.pathname.split("/");
  if (version !== "v1" || collection !== "environments" || !isRelayId(id) || extra !== undefined)
    return;
  if ((role === "browser" || role === "companion") && tunnelId === undefined) return { role, id };
  if (role === "tunnel" && isRelayId(tunnelId)) return { role, id, tunnelId } as const;
}

async function sameCredential(presented: string, expected: string) {
  const encoder = new TextEncoder();
  const digests = await Promise.all(
    [presented, expected].map((key) => crypto.subtle.digest("SHA-256", encoder.encode(key))),
  );
  const [one, two] = digests;
  return one && two && crypto.subtle.timingSafeEqual(one, two);
}

export default {
  async fetch(request, env) {
    // 账号服务与中继同一个 Worker、同一个 D1（ADR-0002/0003）；accounts 拥有的路径先交给它。
    const accountConfig = readAccountServiceConfig(env);
    const url = new URL(request.url);
    if (accountConfig) {
      const db = openDatabase(env.DB);
      const accounts = createAccountService(db, accountConfig, {
        beforeDeleteAccount: (accountId) => unlinkAccountEnvironments(db, accountId),
      });
      const accountResponse = accounts.handle(request);
      if (accountResponse) return accountResponse;
      if (url.pathname === ACCOUNT_ENVIRONMENTS_PATH)
        return handleAccountEnvironments(request, accounts, accountConfig, db);
      if (url.pathname === ENVIRONMENT_LINK_STATUS_PATH)
        return handleEnvironmentLinkStatus(request, db);
    }

    const route = matchRoute(url);
    if (!route) return new Response(null, { status: 404 });
    const fromWeb = route.role === "discovery" || route.role === "browser";
    const webOrigin = env.HERDBEAT_WEB_ORIGIN;
    if (fromWeb && request.headers.get("Origin") !== webOrigin)
      return new Response(null, { status: 403 });

    const cors = {
      "Access-Control-Allow-Origin": webOrigin,
      "Cache-Control": "no-store",
    };
    const discovery = route.role === "discovery";
    if (discovery && request.method === "OPTIONS")
      return new Response(null, {
        status: 204,
        headers: {
          ...cors,
          "Access-Control-Allow-Methods": "GET",
          "Access-Control-Allow-Headers": "Authorization",
        },
      });

    const protocols = request.headers
      .get("Sec-WebSocket-Protocol")
      ?.split(",")
      .map((value) => value.trim());
    if (
      !discovery &&
      (request.headers.get("Upgrade")?.toLowerCase() !== "websocket" ||
        protocols?.[0] !== RELAY_PROTOCOL ||
        protocols.length !== 2)
    )
      return new Response(null, { status: 426 });

    const credential = discovery
      ? request.headers.get("Authorization")?.match(/^Bearer (\S+)$/)?.[1]
      : protocols?.[1];
    if (!isAccountKey(credential))
      return new Response(null, {
        status: 401,
        ...(discovery && { headers: cors }),
      });

    let account: string | undefined;
    for (const [name, keys] of Object.entries(readAccounts(env.HERDBEAT_ACCOUNTS))) {
      if (await sameCredential(credential, fromWeb ? keys.discovery : keys.connector))
        account = name;
    }
    if (!account)
      return new Response(null, {
        status: 401,
        ...(discovery && { headers: cors }),
      });
    // 链接存 D1，由 Worker 读写；DO 只持有连接与隧道。
    const db = openDatabase(env.DB);
    const relay = env.ACCOUNT_RELAY.getByName(account);
    if (route.role === "discovery") {
      if (request.method !== "GET") return new Response(null, { status: 405, headers: cors });
      const ids = await listEnvironmentLinks(db, account);
      const online = new Set(await relay.onlineEnvironments(ids));
      return Response.json(
        ids.map((id) => ({ id, online: online.has(id) })),
        { headers: cors },
      );
    }
    if (route.role === "companion") {
      const publicKey = url.searchParams.get("key");
      if (!isEnvironmentKey(publicKey)) return new Response(null, { status: 400 });
      const result = await linkEnvironment(db, {
        accountId: account,
        environmentId: route.id,
        publicKey,
      });
      if (result !== "linked")
        return new Response(null, {
          status: result === "different_key" ? 409 : 429,
        });
    }
    return relay.fetch(request);
  },
} satisfies ExportedHandler<Env>;

// WebSocket attachment 跨休眠持久化，恢复后按 schema 收窄，不直接断言。
const connectionSchema = z.discriminatedUnion("role", [
  z.object({ role: z.literal("companion"), environmentId: z.string(), generation: z.string() }),
  z.object({
    role: z.enum(["browser", "tunnel"]),
    environmentId: z.string(),
    generation: z.string(),
    tunnelId: z.string(),
  }),
]);
type Connection = z.infer<typeof connectionSchema>;

function connectionOf(socket: WebSocket): Connection {
  return connectionSchema.parse(socket.deserializeAttachment());
}

export class AccountRelay extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  private sockets(tag: string) {
    return this.ctx.getWebSockets(tag).filter((socket) => socket.readyState === WebSocket.OPEN);
  }

  private upgrade(connection: Connection, tag: string) {
    const [client, server] = Object.values(new WebSocketPair());
    if (!client || !server) throw new Error("WebSocket pair unavailable.");
    const tags = [tag, connection.generation];
    if (connection.role === "browser") tags.push("browser:" + connection.generation);
    this.ctx.acceptWebSocket(server, tags);
    server.serializeAttachment(connection);
    return new Response(null, {
      status: 101,
      webSocket: client,
      headers: { "Sec-WebSocket-Protocol": RELAY_PROTOCOL },
    });
  }

  onlineEnvironments(ids: string[]) {
    return ids.filter((id) => this.sockets(id).length > 0);
  }

  // Worker 已完成鉴权与 D1 链接登记，这里只处理 WebSocket 连接。
  fetch(request: Request) {
    const route = matchRoute(new URL(request.url));
    if (!route || route.role === "discovery") return new Response(null, { status: 404 });

    const { id } = route;
    if (route.role === "companion") {
      this.sockets(id).forEach((socket) => socket.close(1012, "Companion reconnected"));
      return this.upgrade(
        {
          role: "companion",
          environmentId: id,
          generation: crypto.randomUUID(),
        },
        id,
      );
    }

    const companion = this.sockets(id)[0];
    if (!companion) return new Response(null, { status: 503 });
    const { generation } = connectionOf(companion);
    if (route.role === "browser") {
      if (this.sockets("browser:" + generation).length >= MAX_TUNNELS)
        return new Response(null, { status: 429 });
      const tunnelId = crypto.randomUUID();
      const response = this.upgrade(
        { role: "browser", environmentId: id, generation, tunnelId },
        tunnelId,
      );
      try {
        companion.send(tunnelId);
      } catch {
        this.sockets(tunnelId)[0]?.close(1011, "Companion unavailable");
        return new Response(null, { status: 503 });
      }
      return response;
    }
    if (route.role !== "tunnel") return new Response(null, { status: 404 });
    const { tunnelId } = route;
    const sockets = this.sockets(tunnelId);
    const waiting = sockets[0] ? connectionOf(sockets[0]) : undefined;
    if (
      sockets.length !== 1 ||
      waiting?.role !== "browser" ||
      waiting.environmentId !== id ||
      waiting.generation !== generation
    )
      return new Response(null, { status: 404 });
    return this.upgrade({ role: "tunnel", environmentId: id, generation, tunnelId }, tunnelId);
  }

  webSocketMessage(socket: WebSocket, message: ArrayBuffer | string) {
    const connection = connectionOf(socket);
    if (
      connection.role === "companion" ||
      typeof message === "string" ||
      !message.byteLength ||
      message.byteLength > MAX_TUNNEL_FRAME
    ) {
      socket.close(1008, "Invalid relay frame");
      return;
    }
    const peer = this.sockets(connection.tunnelId).find((candidate) => candidate !== socket);
    if (!peer) {
      socket.close(1011, "Tunnel peer unavailable");
      return;
    }
    try {
      peer.send(message);
    } catch {
      socket.close(1011, "Tunnel peer unavailable");
    }
  }

  webSocketClose(socket: WebSocket) {
    this.closePeers(socket);
    if (socket.readyState !== WebSocket.CLOSED) socket.close(1000, "Relay connection closed");
  }

  private closePeers(socket: WebSocket) {
    const connection = connectionOf(socket);
    const peers = this.sockets(
      connection.role === "companion" ? connection.generation : connection.tunnelId,
    );
    peers.forEach((peer) => {
      if (peer !== socket) peer.close(1000, "Relay connection closed");
    });
  }

  webSocketError(socket: WebSocket) {
    this.closePeers(socket);
    if (socket.readyState !== WebSocket.CLOSED) socket.close(1011, "Relay connection failed");
  }
}
