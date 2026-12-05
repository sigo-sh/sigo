import {
  previewProxyResponseSchema,
  RELAY_PREVIEW_REQUEST,
  RELAY_PREVIEW_RESPONSE,
  RELAY_WEBHOOK_ACK,
  RELAY_WEBHOOK_DELIVER,
  RELAY_WEBHOOK_DRAIN,
  type PreviewProxyRequest,
  type PreviewProxyResponse,
  type SealedWebhookDelivery,
} from "@sigo/cloud-environments/contract";
import { SealedWebhookMailbox } from "@sigo/cloud-environments/server";
import {
  isRelayId,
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
import { openDurableObjectSqliteStore, type DurableObjectSqliteStorage } from "@sigo/sqlite-store";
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

function adaptStorage(storage: DurableObjectStorage): DurableObjectSqliteStorage {
  return {
    sql: {
      exec(query, ...bindings) {
        return storage.sql.exec(query, ...bindings);
      },
    },
    transactionSync<T>(closure: () => T): T {
      return storage.transactionSync(closure);
    },
  };
}

export interface EnvironmentStatus {
  online: boolean;
  latencyMs: number | null;
  lastSeenAt: number | null;
}

/**
 * One DO per Environment: holds the Companion connection, browser tunnels, online status,
 * and the zero-knowledge `SealedWebhookMailbox` (X25519 ciphertext only, never plaintext).
 * Authorization (whether the Environment is registered, key matches, and Account owns it) is checked by the Worker against D1;
 * proof that the Companion holds the registered key happens here via challenge-response.
 */
export class EnvironmentRelay extends DurableObject<object> {
  private mailboxInstance: SealedWebhookMailbox | null = null;
  private readonly pendingPreviews = new Map<
    string,
    {
      readonly resolve: (value: PreviewProxyResponse | null) => void;
      readonly timer: ReturnType<typeof setTimeout>;
    }
  >();

  constructor(ctx: DurableObjectState, env: object) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  private mailbox(): SealedWebhookMailbox {
    if (!this.mailboxInstance) {
      this.mailboxInstance = new SealedWebhookMailbox(
        openDurableObjectSqliteStore(adaptStorage(this.ctx.storage)),
      );
    }
    return this.mailboxInstance;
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

  private deliverPendingToCompanion(socket: WebSocket): void {
    const pending = this.mailbox().listPending();
    for (const delivery of pending) {
      try {
        socket.send(RELAY_WEBHOOK_DELIVER + JSON.stringify(delivery));
      } catch {
        // Companion socket closed mid-flush; remaining deliveries stay queued for next connect.
        break;
      }
    }
  }

  async status(): Promise<EnvironmentStatus> {
    const companion = this.companion();
    const lastSeenAt = (await this.ctx.storage.get<number>(LAST_SEEN_KEY)) ?? null;
    return companion
      ? { online: true, latencyMs: companion[1].latencyMs, lastSeenAt: Date.now() }
      : { online: false, latencyMs: null, lastSeenAt };
  }

  /** Queues an X25519-sealed webhook delivery and immediately pushes it if Companion is online. */
  async enqueueWebhook(
    delivery: SealedWebhookDelivery,
  ): Promise<{ queuedCount: number; deliveredLive: boolean }> {
    const queuedCount = this.mailbox().enqueue(delivery);
    const companion = this.companion();
    let deliveredLive = false;
    if (companion) {
      try {
        companion[0].send(RELAY_WEBHOOK_DELIVER + JSON.stringify(delivery));
        deliveredLive = true;
      } catch {
        // Leave queued in mailbox until Companion reconnects and drains.
      }
    }
    return { queuedCount, deliveredLive };
  }

  async listPendingWebhooks(
    limit?: number,
  ): Promise<{ queuedCount: number; deliveries: SealedWebhookDelivery[] }> {
    const mailbox = this.mailbox();
    return {
      queuedCount: mailbox.queuedCount(),
      deliveries: mailbox.listPending(limit),
    };
  }

  async ackWebhook(deliveryId: string): Promise<{ acknowledged: boolean; queuedCount: number }> {
    return this.mailbox().acknowledge(deliveryId);
  }

  async queuedWebhookCount(): Promise<number> {
    return this.mailbox().queuedCount();
  }

  async purgeRouteWebhooks(routeId: string): Promise<number> {
    return this.mailbox().purgeRoute(routeId);
  }

  /** Forward an authenticated Live Preview HTTP request over the active Companion control socket. */
  async proxyPreview(
    input: Omit<PreviewProxyRequest, "requestId">,
  ): Promise<PreviewProxyResponse | null> {
    const companion = this.companion();
    if (!companion) return null;
    const requestId = crypto.randomUUID();
    const payload: PreviewProxyRequest = {
      requestId,
      method: input.method,
      path: input.path,
      ...(input.cookie !== undefined && { cookie: input.cookie }),
      ...(input.accept !== undefined && { accept: input.accept }),
    };

    return new Promise<PreviewProxyResponse | null>((resolve) => {
      const timer = setTimeout(() => {
        this.pendingPreviews.delete(requestId);
        resolve(null);
      }, 15_000);
      this.pendingPreviews.set(requestId, { resolve, timer });
      try {
        companion[0].send(RELAY_PREVIEW_REQUEST + JSON.stringify(payload));
      } catch {
        clearTimeout(timer);
        this.pendingPreviews.delete(requestId);
        resolve(null);
      }
    });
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
      if (typeof message === "string" && message.startsWith(RELAY_WEBHOOK_ACK)) {
        const deliveryId = message.slice(RELAY_WEBHOOK_ACK.length).trim();
        if (!isRelayId(deliveryId)) {
          socket.close(1008, "Invalid relay frame");
          return;
        }
        this.mailbox().acknowledge(deliveryId);
        return;
      }
      if (message === RELAY_WEBHOOK_DRAIN) {
        this.deliverPendingToCompanion(socket);
        return;
      }
      if (typeof message === "string" && message.startsWith(RELAY_PREVIEW_RESPONSE)) {
        const rawJson = message.slice(RELAY_PREVIEW_RESPONSE.length);
        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(rawJson);
        } catch {
          return;
        }
        const parsed = previewProxyResponseSchema.safeParse(parsedJson);
        if (!parsed.success) return;
        const pending = this.pendingPreviews.get(parsed.data.requestId);
        if (!pending) return;
        clearTimeout(pending.timer);
        this.pendingPreviews.delete(parsed.data.requestId);
        pending.resolve(parsed.data);
        return;
      }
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
    this.deliverPendingToCompanion(socket);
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
