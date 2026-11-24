import { openBrowserChannel, TunnelSocket, waitForTunnel } from "@herdbeat/relay-tunnel";
import {
  isAccountToken,
  MAX_RELAY_REQUEST_BODY,
  relayEnvironmentPath,
  relaySocketUrl,
  RELAY_PROTOCOL,
  responseFrame,
  type TunnelRequest,
  type TunnelResponseHead,
  TUNNEL_IDLE_MS,
  TUNNEL_TIMEOUT_MS,
} from "@herdbeat/relay/contract";

import type { RemoteEnvironment } from "./relay-route.ts";
import type { RemoteConnection } from "./remote-connection.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

function readHeaders(bytes: Uint8Array<ArrayBuffer>): TunnelResponseHead {
  if (bytes[0] !== responseFrame.headers) throw new Error("Missing environment response.");
  const value: unknown = JSON.parse(decoder.decode(bytes.subarray(1)));
  if (
    typeof value !== "object" ||
    !value ||
    !("status" in value) ||
    typeof value.status !== "number" ||
    !Number.isInteger(value.status) ||
    value.status < 200 ||
    value.status > 599 ||
    !("contentType" in value) ||
    typeof value.contentType !== "string"
  )
    throw new Error("Invalid environment response.");
  const session = "session" in value ? value.session : undefined;
  if (session !== undefined && session !== null && typeof session !== "string")
    throw new Error("Invalid environment session.");
  return {
    status: value.status,
    contentType: value.contentType,
    ...(session !== undefined && { session }),
  };
}

/**
 * 远程环境的 fetch：每个 `/api/*` 请求开一条经中继的端到端加密隧道。中继凭账号 JWT 放行，只见密文；
 * AccessSession 在加密响应头里下发，存在本标签页，不经过中继明文。
 */
export function createRelayFetch(
  { service, environmentId: environment }: RemoteEnvironment,
  connection: RemoteConnection,
): typeof fetch {
  const socketUrl = relaySocketUrl(service, relayEnvironmentPath(environment) + "/browser");
  return async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (
      request.method !== "POST" ||
      url.origin !== window.location.origin ||
      !url.pathname.startsWith("/api/") ||
      url.search
    )
      throw new Error("Missing remote environment connection.");
    const [pin, credential] = await Promise.all([connection.pin(), connection.credential()]);
    if (!isAccountToken(credential)) throw new Error("Invalid account token.");

    const body = await request.text();
    if (encoder.encode(body).byteLength > MAX_RELAY_REQUEST_BODY)
      throw new Error("Environment request is too large.");
    const lifetime = request.signal;
    lifetime.throwIfAborted();
    const handshake = AbortSignal.any([lifetime, AbortSignal.timeout(TUNNEL_TIMEOUT_MS)]);
    const socket = new WebSocket(socketUrl, [RELAY_PROTOCOL, credential]);
    const tunnel = new TunnelSocket(socket, lifetime);
    try {
      await waitForTunnel(socket, handshake);
      const sessionKey = `herdbeat-relay-session:${service.origin}:${environment}`;
      const payload: TunnelRequest = {
        path: url.pathname,
        body,
        session: sessionStorage.getItem(sessionKey),
      };
      const channel = await openBrowserChannel(
        environment,
        pin,
        await tunnel.read(handshake),
        encoder.encode(JSON.stringify(payload)),
      );
      await tunnel.send(channel.encrypted, handshake);
      const head = readHeaders(await channel.decrypt(await tunnel.read(handshake)));
      if (head.session === null) sessionStorage.removeItem(sessionKey);
      else if (head.session !== undefined) sessionStorage.setItem(sessionKey, head.session);
      const stream = new ReadableStream<Uint8Array<ArrayBuffer>>({
        async pull(controller) {
          try {
            while (true) {
              const idle = AbortSignal.any([lifetime, AbortSignal.timeout(TUNNEL_IDLE_MS)]);
              const frame = await channel.decrypt(await tunnel.read(idle));
              if (frame[0] === responseFrame.heartbeat && frame.length === 1) continue;
              if (frame[0] === responseFrame.data && frame.length > 1) {
                controller.enqueue(frame.subarray(1));
              } else if (frame[0] === responseFrame.end && frame.length === 1) {
                tunnel.close();
                controller.close();
              } else {
                throw new Error("Invalid environment response frame.");
              }
              return;
            }
          } catch (error) {
            tunnel.close();
            controller.error(error);
          }
        },
        cancel() {
          tunnel.close();
        },
      });
      return new Response(stream, {
        status: head.status,
        headers: {
          "Content-Type": head.contentType,
          "Cache-Control": "no-store",
        },
      });
    } catch (error) {
      tunnel.close();
      throw error;
    }
  };
}
