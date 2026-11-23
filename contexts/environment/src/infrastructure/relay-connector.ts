import { request, type IncomingMessage } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { accessSessionCookie } from "@herdbeat/access/server";
import {
  isRelayId,
  MAX_RELAY_REQUEST_BODY,
  MAX_TUNNELS,
  relayEnvironmentPath,
  relaySocketUrl,
  RELAY_PROTOCOL,
  responseFrame,
  type TunnelRequest,
  type TunnelResponseHead,
  TUNNEL_HEARTBEAT_MS,
  TUNNEL_TIMEOUT_MS,
} from "@herdbeat/relay/contract";
import {
  joinBytes,
  MAX_RESPONSE_CHUNK,
  openCompanionChannel,
  TunnelSocket,
  waitForTunnel,
} from "@herdbeat/relay-tunnel";

interface Options {
  relay: URL;
  connectorKey: string;
  environmentId: string;
  identity: { publicKey: string; signingKey: CryptoKey };
  local: { port: number; origin: URL };
}

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

function readRequest(plaintext: Uint8Array<ArrayBuffer>): TunnelRequest {
  const raw: unknown = JSON.parse(decoder.decode(plaintext));
  if (
    typeof raw !== "object" ||
    !raw ||
    !("path" in raw) ||
    typeof raw.path !== "string" ||
    !/^\/api\/[a-z]+(?:\/[a-z]+)?$/.test(raw.path) ||
    !("body" in raw) ||
    typeof raw.body !== "string" ||
    Buffer.byteLength(raw.body) > MAX_RELAY_REQUEST_BODY ||
    !("session" in raw) ||
    (raw.session !== null && typeof raw.session !== "string")
  )
    throw new Error("Invalid environment API request.");
  return { path: raw.path, body: raw.body, session: raw.session };
}

function requestLocalApi(
  local: Options["local"],
  { path, body }: TunnelRequest,
  cookie: string | undefined,
  signal: AbortSignal,
) {
  return new Promise<IncomingMessage>((resolve, reject) => {
    const call = request(
      {
        hostname: "127.0.0.1",
        port: local.port,
        method: "POST",
        path,
        signal,
        headers: {
          Host: local.origin.host,
          Origin: local.origin.origin,
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
          ...(cookie && { Cookie: cookie }),
        },
      },
      resolve,
    );
    call.on("error", reject);
    call.end(body);
  });
}

export async function runRelayConnector(options: Options, signal: AbortSignal) {
  const { relay, connectorKey, environmentId, identity, local } = options;
  const path = relayEnvironmentPath(environmentId);
  const accessCookie = accessSessionCookie(local.origin);
  const protocols = [RELAY_PROTOCOL, connectorKey];
  const registration = relaySocketUrl(relay, path + "/companion");
  registration.searchParams.set("key", identity.publicKey);
  let backoff = 500;

  async function serveTunnel(id: string, owner: AbortSignal) {
    const socket = new WebSocket(
      relaySocketUrl(relay, path + "/tunnel/" + id),
      protocols,
    );
    const disconnected = new AbortController();
    socket.addEventListener("close", () => disconnected.abort(), {
      once: true,
    });
    const connected = AbortSignal.any([disconnected.signal, owner]);
    const tunnel = new TunnelSocket(socket, connected);
    const handshake = AbortSignal.any([
      connected,
      AbortSignal.timeout(TUNNEL_TIMEOUT_MS),
    ]);
    try {
      await waitForTunnel(socket, handshake);
      const channel = await openCompanionChannel(
        environmentId,
        identity.signingKey,
      );
      await tunnel.send(channel.greeting, handshake);
      const { request: plaintext, encrypt } = await channel.accept(
        await tunnel.read(handshake),
      );

      let sending = Promise.resolve();
      function send(
        kind: number,
        content: Uint8Array<ArrayBuffer> = new Uint8Array(),
      ) {
        sending = sending.then(async () => {
          await tunnel.send(
            await encrypt(joinBytes(Uint8Array.of(kind), content)),
            connected,
          );
        });
        return sending;
      }

      const apiRequest = readRequest(plaintext);
      const reply = await requestLocalApi(
        local,
        apiRequest,
        accessCookie.forRequest(apiRequest.session),
        connected,
      );
      if (!reply.statusCode) throw new Error("Missing local response status.");
      const session = accessCookie.update(reply.headers["set-cookie"]?.[0]);
      const header: TunnelResponseHead = {
        status: reply.statusCode,
        contentType: reply.headers["content-type"] ?? "application/json",
        ...(session !== undefined && { session }),
      };
      await send(responseFrame.headers, encoder.encode(JSON.stringify(header)));

      // 空闲时仍证明数据通道可达。所有帧共用顺序计数器。
      const heartbeat = setInterval(() => {
        void send(responseFrame.heartbeat).catch(() => disconnected.abort());
      }, TUNNEL_HEARTBEAT_MS);
      try {
        for await (const chunk of reply) {
          if (!Buffer.isBuffer(chunk))
            throw new Error("Invalid local response.");
          for (
            let offset = 0;
            offset < chunk.length;
            offset += MAX_RESPONSE_CHUNK
          ) {
            const bytes = Uint8Array.from(
              chunk.subarray(offset, offset + MAX_RESPONSE_CHUNK),
            );
            await send(responseFrame.data, bytes);
          }
        }
      } finally {
        clearInterval(heartbeat);
      }
      await send(responseFrame.end);
    } finally {
      tunnel.close();
      disconnected.abort();
    }
  }

  while (!signal.aborted) {
    const socket = new WebSocket(registration, protocols);
    const disconnected = new AbortController();
    const connected = AbortSignal.any([disconnected.signal, signal]);
    const tunnels = new Set<string>();
    socket.addEventListener("close", () => disconnected.abort(), {
      once: true,
    });
    socket.addEventListener("error", () => disconnected.abort(), {
      once: true,
    });
    socket.addEventListener("message", ({ data }) => {
      if (data === "pong") {
        lastPong = Date.now();
        return;
      }
      if (
        connected.aborted ||
        !isRelayId(data) ||
        tunnels.has(data) ||
        tunnels.size >= MAX_TUNNELS
      )
        return;
      tunnels.add(data);
      void serveTunnel(data, connected)
        .catch(() => undefined)
        .finally(() => tunnels.delete(data));
    });
    let lastPong = Date.now();
    try {
      await waitForTunnel(
        socket,
        AbortSignal.any([connected, AbortSignal.timeout(TUNNEL_TIMEOUT_MS)]),
      );
      backoff = 500;
      lastPong = Date.now();
      while (!connected.aborted) {
        if (
          Date.now() - lastPong > 30_000 ||
          socket.readyState !== WebSocket.OPEN
        )
          break;
        socket.send("ping");
        await delay(10_000, undefined, { signal: connected });
      }
    } catch {
      // 中继重连独立于 Companion 的本地监听。
    } finally {
      disconnected.abort();
      socket.close();
    }
    await delay(backoff, undefined, { signal }).catch(() => undefined);
    backoff = Math.min(backoff * 2, 8000);
  }
}
