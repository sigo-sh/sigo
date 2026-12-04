import { MAX_RESPONSE_CHUNK } from "@sigo/relay-tunnel";
import {
  RecordsMessageAssembler,
  RELAY_RECORDS_CONTENT_TYPE,
  RELAY_RECORDS_PATH,
  RELAY_RECORDS_PROTOCOL,
  responseFrame,
  type TunnelResponseHead,
} from "@sigo/relay/contract";

// Relay tunnel <-> local data channel (ADR-0028, SIGO-293): when the browser requests `RELAY_RECORDS_PATH` via Relay,
// Companion's relay connector opens a local data-channel WebSocket as a trusted device (`X-Sigo-Tunnel` + AccessSession cookie
// + observe holder proof in query string) instead of HTTP, relaying record bytes both ways. Authorization, revocation, and takeover
// arbitration are enforced by the local data channel per device identity; this bridge does not inspect records.

const encoder = new TextEncoder();

/** Upper bound on unsent downstream bytes toward Relay: exceeding it indicates a stalled browser, so close the channel (client reattaches on reconnect). */
const MAX_PENDING_DOWNSTREAM = 8 * 1024 * 1024;

/**
 * Node's WebSocket (undici) accepts `{ protocols, headers }` so trusted-device headers can be sent on handshake.
 * DOM types lack this overload, so declare Node's actual signature here.
 */
type NodeWebSocketConstructor = new (
  url: URL,
  init: { protocols: string[]; headers: Record<string, string> },
) => WebSocket;
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Node runtime WebSocket supports the init object, which DOM types omit
const NodeWebSocket = WebSocket as unknown as NodeWebSocketConstructor;

export interface RecordsBridgeOptions {
  /** Local listener (port hosting the data-channel WebSocket) and its origin. */
  local: { port: number; origin: URL; tunnelKey: string };
  /** Initial request body: JSON of the observe holder proof. */
  proof: string;
  /** AccessSession cookie for this tunnel. */
  cookie: string | undefined;
  /** Tunnel lifetime signal; closes the local WebSocket when aborted. */
  signal: AbortSignal;
  /** Send one response frame (headers, data, end), encrypted in order. */
  send(kind: number, content?: Uint8Array<ArrayBuffer>): Promise<void>;
  /** Sequential plaintext chunks from follow-up browser requests (upstream frames). Throws or ends when the tunnel closes. */
  followUps: AsyncIterable<Uint8Array<ArrayBuffer>>;
}

/** Local data-channel WebSocket URL: encodes the proof verbatim as base64url in the query string (handshakes have no body). */
export function localRecordsUrl(port: number, proof: string): URL {
  const url = new URL(RELAY_RECORDS_PATH, `ws://127.0.0.1:${port}`);
  if (proof) url.searchParams.set("proof", Buffer.from(proof).toString("base64url"));
  return url;
}

/**
 * Bridge a data channel until either side closes. Returns 502 if the local WebSocket fails to open
 * (invalid proof, expired session, or rejected by Companion); otherwise returns 200 and sends an end frame on close.
 */
export async function bridgeRecords(options: RecordsBridgeOptions): Promise<void> {
  const { local, signal } = options;
  const send = (kind: number, content?: Uint8Array<ArrayBuffer>) => options.send(kind, content);
  const socket = new NodeWebSocket(localRecordsUrl(local.port, options.proof), {
    protocols: [RELAY_RECORDS_PROTOCOL],
    headers: {
      Origin: local.origin.origin,
      "X-Sigo-Tunnel": local.tunnelKey,
      ...(options.cookie && { Cookie: options.cookie }),
    },
  });
  socket.binaryType = "arraybuffer";
  const stop = () => socket.close();
  signal.addEventListener("abort", stop, { once: true });
  // Attach downstream handling before handshake: Companion sends `hello` immediately on open, so waiting until
  // response headers finish would drop early records. Messages queue behind `headersSent` and flush after 200 headers.
  let pending = 0;
  let sendHeaders!: () => void;
  const headersSent = new Promise<void>((resolve) => {
    sendHeaders = resolve;
  });
  let downstream = headersSent;
  socket.addEventListener("message", ({ data }) => {
    if (!(data instanceof ArrayBuffer) || data.byteLength === 0) return;
    pending += data.byteLength;
    if (pending > MAX_PENDING_DOWNSTREAM) {
      socket.close();
      return;
    }
    const bytes = new Uint8Array(data);
    downstream = downstream.then(async () => {
      for (let offset = 0; offset < bytes.byteLength; offset += MAX_RESPONSE_CHUNK)
        await send(responseFrame.data, bytes.slice(offset, offset + MAX_RESPONSE_CHUNK));
      pending -= bytes.byteLength;
    });
    downstream.catch(() => socket.close());
  });
  try {
    const opened = await new Promise<boolean>((resolve) => {
      socket.addEventListener("open", () => resolve(true), { once: true });
      socket.addEventListener("close", () => resolve(false), { once: true });
    });
    const closed = new Promise<void>((resolve) => {
      if (socket.readyState === WebSocket.CLOSED) resolve();
      else socket.addEventListener("close", () => resolve(), { once: true });
    });
    if (!opened) {
      const head: TunnelResponseHead = { status: 502, contentType: "application/json" };
      await send(responseFrame.headers, encoder.encode(JSON.stringify(head)));
      await send(
        responseFrame.data,
        encoder.encode(JSON.stringify({ error: "records_unavailable" })),
      );
      await send(responseFrame.end);
      return;
    }
    const head: TunnelResponseHead = { status: 200, contentType: RELAY_RECORDS_CONTENT_TYPE };
    await send(responseFrame.headers, encoder.encode(JSON.stringify(head)));
    sendHeaders();

    const upstream = (async () => {
      const assembler = new RecordsMessageAssembler();
      for await (const piece of options.followUps) {
        const message = assembler.push(piece);
        if (message && socket.readyState === WebSocket.OPEN) socket.send(message);
      }
    })();
    upstream.catch(() => socket.close());

    await closed;
    await downstream.catch(() => undefined);
    if (!signal.aborted) await send(responseFrame.end);
  } finally {
    signal.removeEventListener("abort", stop);
    socket.close();
  }
}
