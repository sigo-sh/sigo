import { openBrowserChannel, TunnelSocket, waitForTunnel } from "@sigo/relay-tunnel";

import {
  isAccountToken,
  MAX_RELAY_REQUEST_BODY,
  relayEnvironmentPath,
  RELAY_RECORDS_PATH,
  relaySocketUrl,
  RELAY_PROTOCOL,
  responseFrame,
  TUNNEL_IDLE_MS,
  TUNNEL_TIMEOUT_MS,
  type TunnelRequest,
  type TunnelResponseHead,
  splitRecordsMessage,
} from "./contract.ts";

// Device-side Relay client (shared by Web and mobile, React-free, using only WebSocket and WebCrypto):
// opens one end-to-end encrypted tunnel through the Relay per environment API request.
// The Relay admits requests via account JWT and sees only ciphertext; AccessSession is returned in encrypted response headers and saved by the caller.

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Opens a Relay WebSocket: browsers call `new WebSocket` directly; native apps attach their own Origin header. */
export type OpenRelaySocket = (url: URL, protocols: string[]) => WebSocket;

export interface RelayTunnelTarget {
  /** Origin of the Account Service (which also acts as the Relay). */
  service: URL;
  environmentId: string;
  /** Environment public key (listed by the Account Service), used to verify the environment's signature during the handshake. */
  pin: string;
  /** Account JWT used by the Relay to authorize the tunnel. */
  credential: string;
  openSocket: OpenRelaySocket;
}

export interface RelayTunnelResponse {
  head: TunnelResponseHead;
  /** Yields response body chunks sequentially; closes the tunnel on completion, error, or early caller return. */
  body: AsyncGenerator<Uint8Array<ArrayBuffer>, void, undefined>;
  close(): void;
}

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

/** Handshake through encrypted response headers: open Relay WebSocket, verify environment signature, send initial request, and read response headers. */
async function openTunnel(
  target: RelayTunnelTarget,
  request: TunnelRequest,
  signal: AbortSignal,
  beforeSend?: () => void,
) {
  if (!isAccountToken(target.credential)) throw new Error("Invalid account token.");
  if (encoder.encode(request.body).byteLength > MAX_RELAY_REQUEST_BODY)
    throw new Error("Environment request is too large.");
  signal.throwIfAborted();
  const url = relaySocketUrl(
    target.service,
    relayEnvironmentPath(target.environmentId) + "/browser",
  );
  const socket = target.openSocket(url, [RELAY_PROTOCOL, target.credential]);
  const tunnel = new TunnelSocket(socket, signal);
  const handshake = AbortSignal.any([signal, AbortSignal.timeout(TUNNEL_TIMEOUT_MS)]);
  try {
    await waitForTunnel(socket, handshake);
    const channel = await openBrowserChannel(
      target.environmentId,
      target.pin,
      await tunnel.read(handshake),
      encoder.encode(JSON.stringify(request)),
    );
    await tunnel.send(channel.encrypted, handshake, beforeSend);
    const head = readHeaders(await channel.decrypt(await tunnel.read(handshake)));
    return { tunnel, channel, head };
  } catch (error) {
    tunnel.close();
    throw error;
  }
}

/** Decrypts the response body frame by frame: skips heartbeats and returns on the end frame; each frame has an idle timeout. Closes the tunnel on exit (including errors or early return). */
async function* readBody(
  tunnel: TunnelSocket,
  decrypt: (data: Uint8Array<ArrayBuffer>) => Promise<Uint8Array<ArrayBuffer>>,
  signal: AbortSignal,
) {
  try {
    while (true) {
      const idle = AbortSignal.any([signal, AbortSignal.timeout(TUNNEL_IDLE_MS)]);
      const frame = await decrypt(await tunnel.read(idle));
      if (frame[0] === responseFrame.heartbeat && frame.length === 1) continue;
      if (frame[0] === responseFrame.end && frame.length === 1) return;
      if (frame[0] !== responseFrame.data || frame.length < 2)
        throw new Error("Invalid environment response frame.");
      yield frame.subarray(1);
    }
  } finally {
    tunnel.close();
  }
}

/** Serializes sends: encryption counters require frames to be encrypted and sent sequentially. */
function serialSender() {
  let sending = Promise.resolve();
  return (task: () => Promise<void>) => {
    const next = sending.then(task);
    sending = next.catch(() => undefined);
    return next;
  };
}

/**
 * Sends one `/api/*` request to an environment through the Relay, returning once encrypted response headers arrive;
 * the response body is decrypted frame by frame on demand.
 * `signal` governs the entire request lifecycle (including reading the body); handshake and per-frame idle each have timeouts.
 * `beforeSend` runs synchronously right before sending the initial request frame and may throw to abort stale operations.
 */
export async function requestThroughRelay(
  target: RelayTunnelTarget,
  request: TunnelRequest,
  signal: AbortSignal,
  beforeSend?: () => void,
): Promise<RelayTunnelResponse> {
  const { tunnel, channel, head } = await openTunnel(target, request, signal, beforeSend);
  return {
    head,
    body: readBody(tunnel, channel.decrypt, signal),
    close: () => tunnel.close(),
  };
}

/** Terminal data channel over the Relay (SIGO-293, see `records-tunnel.ts`). */
export interface RelayRecordsTunnel {
  head: TunnelResponseHead;
  /** Downstream record bytes (chunks are not aligned to record boundaries); closes the tunnel on completion, error, or early exit. */
  body: AsyncGenerator<Uint8Array<ArrayBuffer>, void, undefined>;
  /** Sends an upstream message (one or more complete records): splits and encrypts pieces in call order. Rejects if the tunnel is closed. */
  send(message: Uint8Array): Promise<void>;
  close(): void;
}

/**
 * Opens a terminal data channel over the Relay: `proof` is the JSON observe proof of key possession (passed by Companion into the local data-channel handshake),
 * and `session` is the AccessSession for this computer. A 200 response header means the local data channel is connected; callers treat other statuses as failed to open.
 */
export async function openRecordsThroughRelay(
  target: RelayTunnelTarget,
  request: { proof: string; session: string | null },
  signal: AbortSignal,
): Promise<RelayRecordsTunnel> {
  const { tunnel, channel, head } = await openTunnel(
    target,
    { path: RELAY_RECORDS_PATH, body: request.proof, session: request.session },
    signal,
  );
  const serial = serialSender();
  return {
    head,
    body: readBody(tunnel, channel.decrypt, signal),
    send(message) {
      let pieces: Uint8Array<ArrayBuffer>[];
      try {
        pieces = splitRecordsMessage(message);
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
      return serial(async () => {
        for (const piece of pieces) await tunnel.send(await channel.seal(piece), signal);
      });
    },
    close: () => tunnel.close(),
  };
}
