import {
  MAX_RELAY_LATENCY_MS,
  MAX_TUNNEL_FRAME,
  MAX_TUNNELS,
  RELAY_CHALLENGE,
  RELAY_LATENCY,
  RELAY_PROOF,
  RELAY_PROTOCOL,
  RELAY_READY,
} from "@sigo/relay/contract";
import { verifyCompanionChallenge } from "@sigo/relay/server";
import { DurableObject } from "cloudflare:workers";
import { z } from "zod";

import { matchRoute } from "./routes.ts";

/** After querying D1, the Worker passes the registered Environment public key to the DO via this header; any external request header with the same name is overwritten by the Worker. */
export const ENVIRONMENT_KEY_HEADER = "X-Sigo-Environment-Key";

/** Connections that do not answer the challenge within this deadline are closed. */
const PROOF_TIMEOUT_MS = 10_000;
const LAST_SEEN_KEY = "lastSeenAt";

// WebSocket attachments persist across hibernation; narrow them with the schema on wakeup instead of asserting.
const connectionSchema = z.discriminatedUnion("role", [
  z.object({
    role: z.literal("pending"),
    environmentId: z.string(),
    publicKey: z.string(),
    nonce: z.string(),
    challengedAt: z.number(),
  }),
  z.object({
    role: z.literal("companion"),
    generation: z.string(),
    latencyMs: z.number(),
  }),
  z.object({
    role: z.enum(["browser", "tunnel"]),
    generation: z.string(),
    tunnelId: z.string(),
  }),
]);
type Connection = z.infer<typeof connectionSchema>;

function connectionOf(socket: WebSocket): Connection {
  return connectionSchema.parse(socket.deserializeAttachment());
}

function randomNonce() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

export interface EnvironmentStatus {
  online: boolean;
  latencyMs: number | null;
  lastSeenAt: number | null;
}

/**
 * One DO per Environment: holds only the Companion connection, browser tunnels, and online status without querying the database.
 * Authorization (whether the Environment is registered, key matches, and Account owns it) is checked by the Worker against D1;
 * proof that the Companion holds the registered key happens here via challenge-response.
 */
export class EnvironmentRelay extends DurableObject<object> {
  constructor(ctx: DurableObjectState, env: object) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  private connections(): [WebSocket, Connection][] {
    return this.ctx
      .getWebSockets()
      .filter((socket) => socket.readyState === WebSocket.OPEN)
      .map((socket) => [socket, connectionOf(socket)]);
  }

  private companion(): [WebSocket, Extract<Connection, { role: "companion" }>] | undefined {
    for (const [socket, connection] of this.connections())
      if (connection.role === "companion") return [socket, connection];
  }

  private upgrade(connection: Connection, tags: string[] = []) {
    const [client, server] = Object.values(new WebSocketPair());
    if (!client || !server) throw new Error("WebSocket pair unavailable.");
    this.ctx.acceptWebSocket(server, tags);
    server.serializeAttachment(connection);
    return {
      server,
      response: new Response(null, {
        status: 101,
        webSocket: client,
        headers: { "Sec-WebSocket-Protocol": RELAY_PROTOCOL },
      }),
    };
  }

  async status(): Promise<EnvironmentStatus> {
    const companion = this.companion();
    const lastSeenAt = (await this.ctx.storage.get<number>(LAST_SEEN_KEY)) ?? null;
    return companion
      ? { online: true, latencyMs: companion[1].latencyMs, lastSeenAt: Date.now() }
      : { online: false, latencyMs: null, lastSeenAt };
  }

  async fetch(request: Request) {
    const route = matchRoute(new URL(request.url));
    if (!route) return new Response(null, { status: 404 });

    if (route.role === "companion") {
      const publicKey = request.headers.get(ENVIRONMENT_KEY_HEADER);
      if (!publicKey) return new Response(null, { status: 500 });
      const nonce = randomNonce();
      const { server, response } = this.upgrade({
        role: "pending",
        environmentId: route.id,
        publicKey,
        nonce,
        challengedAt: Date.now(),
      });
      server.send(RELAY_CHALLENGE + nonce);
      if ((await this.ctx.storage.getAlarm()) === null)
        await this.ctx.storage.setAlarm(Date.now() + PROOF_TIMEOUT_MS);
      return response;
    }

    const companion = this.companion();
    if (!companion) return new Response(null, { status: 503 });
    const [companionSocket, { generation }] = companion;
    if (route.role === "browser") {
      const browsers = this.connections().filter(
        ([, connection]) => connection.role === "browser" && connection.generation === generation,
      );
      if (browsers.length >= MAX_TUNNELS) return new Response(null, { status: 429 });
      const tunnelId = crypto.randomUUID();
      const { server, response } = this.upgrade({ role: "browser", generation, tunnelId }, [
        tunnelId,
      ]);
      try {
        companionSocket.send(tunnelId);
      } catch {
        server.close(1011, "Companion unavailable");
        return new Response(null, { status: 503 });
      }
      return response;
    }

    // Tunnel IDs are sent only to a challenged Companion; possessing one connects to the waiting browser, and traffic remains protected by the end-to-end handshake.
    if (route.role !== "tunnel") return new Response(null, { status: 404 });
    const { tunnelId } = route;
    const sockets = this.ctx
      .getWebSockets(tunnelId)
      .filter((socket) => socket.readyState === WebSocket.OPEN);
    const waiting = sockets[0] ? connectionOf(sockets[0]) : undefined;
    if (sockets.length !== 1 || waiting?.role !== "browser" || waiting.generation !== generation)
      return new Response(null, { status: 404 });
    return this.upgrade({ role: "tunnel", generation, tunnelId }, [tunnelId]).response;
  }

  async webSocketMessage(socket: WebSocket, message: ArrayBuffer | string) {
    const connection = connectionOf(socket);
    if (connection.role === "pending") {
      await this.answer(socket, connection, message);
      return;
    }
    if (connection.role === "companion") {
      const latency =
        typeof message === "string" && message.startsWith(RELAY_LATENCY)
          ? Number(message.slice(RELAY_LATENCY.length))
          : Number.NaN;
      if (!Number.isInteger(latency) || latency < 0 || latency > MAX_RELAY_LATENCY_MS) {
        socket.close(1008, "Invalid relay frame");
        return;
      }
      socket.serializeAttachment({ ...connection, latencyMs: latency });
      return;
    }
    if (
      typeof message === "string" ||
      !message.byteLength ||
      message.byteLength > MAX_TUNNEL_FRAME
    ) {
      socket.close(1008, "Invalid relay frame");
      return;
    }
    const peer = this.ctx
      .getWebSockets(connection.tunnelId)
      .find((candidate) => candidate !== socket && candidate.readyState === WebSocket.OPEN);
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

  private async answer(
    socket: WebSocket,
    connection: Extract<Connection, { role: "pending" }>,
    message: ArrayBuffer | string,
  ) {
    const proven =
      typeof message === "string" &&
      message.startsWith(RELAY_PROOF) &&
      (await verifyCompanionChallenge({
        environmentId: connection.environmentId,
        publicKey: connection.publicKey,
        nonce: connection.nonce,
        proof: message.slice(RELAY_PROOF.length),
      }));
    if (!proven) {
      socket.close(1008, "Invalid environment proof");
      return;
    }
    // A newly connected Companion supersedes the old connection, closing tunnels from the previous generation.
    for (const [other, previous] of this.connections())
      if (other !== socket && previous.role === "companion") this.closeCompanion(other, previous);
    socket.serializeAttachment({
      role: "companion",
      generation: crypto.randomUUID(),
      latencyMs: Date.now() - connection.challengedAt,
    } satisfies Connection);
    socket.send(RELAY_READY);
    await this.ctx.storage.put(LAST_SEEN_KEY, Date.now());
  }

  private closeCompanion(
    socket: WebSocket,
    connection: Extract<Connection, { role: "companion" }>,
  ) {
    socket.close(1012, "Companion reconnected");
    this.closeGeneration(connection.generation, socket);
  }

  private closeGeneration(generation: string, except: WebSocket) {
    for (const [peer, connection] of this.connections())
      if (peer !== except && connection.role !== "pending" && connection.generation === generation)
        peer.close(1000, "Relay connection closed");
  }

  async alarm() {
    let pending = false;
    for (const [socket, connection] of this.connections()) {
      if (connection.role !== "pending") continue;
      if (Date.now() - connection.challengedAt >= PROOF_TIMEOUT_MS)
        socket.close(1008, "Environment proof timeout");
      else pending = true;
    }
    if (pending) await this.ctx.storage.setAlarm(Date.now() + PROOF_TIMEOUT_MS);
  }

  async webSocketClose(socket: WebSocket) {
    await this.release(socket);
    if (socket.readyState !== WebSocket.CLOSED) socket.close(1000, "Relay connection closed");
  }

  async webSocketError(socket: WebSocket) {
    await this.release(socket);
    if (socket.readyState !== WebSocket.CLOSED) socket.close(1011, "Relay connection failed");
  }

  private async release(socket: WebSocket) {
    const connection = connectionOf(socket);
    if (connection.role === "pending") return;
    if (connection.role === "companion") {
      this.closeGeneration(connection.generation, socket);
      // Record last seen timestamp; if superseded by a new connection, status still reports online from the new connection.
      await this.ctx.storage.put(LAST_SEEN_KEY, Date.now());
      return;
    }
    for (const peer of this.ctx.getWebSockets(connection.tunnelId))
      if (peer !== socket && peer.readyState === WebSocket.OPEN)
        peer.close(1000, "Relay connection closed");
  }
}
