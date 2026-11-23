import {
  isAccountKey,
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
import {
  openBrowserChannel,
  TunnelSocket,
  waitForTunnel,
} from "@herdbeat/relay-tunnel";
import { accountKey } from "./relay-route.js";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

function readHeaders(bytes: Uint8Array<ArrayBuffer>): TunnelResponseHead {
  if (bytes[0] !== responseFrame.headers)
    throw new Error("Missing environment response.");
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

export function createRelayFetch(
  relay: URL,
  environment: string,
  pin: string,
): typeof fetch {
  const socketUrl = relaySocketUrl(
    relay,
    relayEnvironmentPath(environment) + "/browser",
  );
  return async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const credential = accountKey(relay);
    if (
      request.method !== "POST" ||
      url.origin !== window.location.origin ||
      !url.pathname.startsWith("/api/") ||
      url.search ||
      !isAccountKey(credential)
    )
      throw new Error("Missing remote environment connection.");

    const body = await request.text();
    if (encoder.encode(body).byteLength > MAX_RELAY_REQUEST_BODY)
      throw new Error("Environment request is too large.");
    const lifetime = request.signal;
    lifetime.throwIfAborted();
    const handshake = AbortSignal.any([
      lifetime,
      AbortSignal.timeout(TUNNEL_TIMEOUT_MS),
    ]);
    const socket = new WebSocket(socketUrl, [RELAY_PROTOCOL, credential]);
    const tunnel = new TunnelSocket(socket, lifetime);
    try {
      await waitForTunnel(socket, handshake);
      const sessionKey = `herdbeat-relay-session:${relay.origin}:${environment}:${pin}`;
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
      const head = readHeaders(
        await channel.decrypt(await tunnel.read(handshake)),
      );
      if (head.session === null) sessionStorage.removeItem(sessionKey);
      else if (head.session !== undefined)
        sessionStorage.setItem(sessionKey, head.session);
      const stream = new ReadableStream<Uint8Array<ArrayBuffer>>({
        async pull(controller) {
          try {
            while (true) {
              const idle = AbortSignal.any([
                lifetime,
                AbortSignal.timeout(TUNNEL_IDLE_MS),
              ]);
              const frame = await channel.decrypt(await tunnel.read(idle));
              if (frame[0] === responseFrame.heartbeat && frame.length === 1)
                continue;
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
