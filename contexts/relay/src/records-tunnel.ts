import { MAX_TUNNEL_FRAME } from "@sigo/relay-tunnel/limits";

// Terminal data channel over the Relay (ADR-0028, SIGO-293): the browser requests `RELAY_RECORDS_PATH` inside an end-to-end encrypted tunnel,
// and Companion connects it to the local listener's data-channel WebSocket (trusted device identity + observe proof of key possession), forwarding the same binary records on both ends.
// - Initial request body is JSON for the observe proof of key possession (Companion passes it verbatim in the WebSocket handshake query param `proof`).
// - Downstream: each local WebSocket message is forwarded as response data frames (a single record may be split across frames; the browser reads records as a stream).
// - Upstream: a data-channel message is split into continuation request frames, each prefixed with a byte indicating whether it is the last piece; Companion reassembles it before handing it to the local data channel.
// The tunnel does not parse record contents: record format belongs to `@sigo/terminals/contract`; this module only transports them.

/** Same as `TERMINAL_RECORDS_PATH` in `@sigo/terminals/contract` (declared separately because the environment context does not depend on terminals). */
export const RELAY_RECORDS_PATH = "/api/terminal/records";
/** Same as `TERMINAL_RECORDS_PROTOCOL` in `@sigo/terminals/contract`. */
export const RELAY_RECORDS_PROTOCOL = "sigo.terminal-records.v1";
/** Content-Type header for data-channel responses. */
export const RELAY_RECORDS_CONTENT_TYPE = "application/vnd.sigo.terminal-records";

/** Max size of a single upstream message, matching the Companion data-channel WebSocket message limit. */
export const MAX_RELAY_RECORDS_MESSAGE: number = 1024 * 1024;

/** First-byte marker for upstream pieces. */
export const recordsPiece = { more: 0, last: 1 } as const;

/** Max size per piece (excluding the leading flag byte): fits inside a single tunnel frame together with the flag byte and 16-byte AES-GCM tag. */
export const MAX_RECORDS_PIECE: number = MAX_TUNNEL_FRAME - 16 - 1;

/** Split an upstream message into plaintext continuation request frames (leading more/last byte). Empty messages are not sent. */
export function splitRecordsMessage(message: Uint8Array): Uint8Array<ArrayBuffer>[] {
  if (message.byteLength === 0) return [];
  if (message.byteLength > MAX_RELAY_RECORDS_MESSAGE)
    throw new Error("Terminal records message is too large.");
  const pieces: Uint8Array<ArrayBuffer>[] = [];
  for (let offset = 0; offset < message.byteLength; offset += MAX_RECORDS_PIECE) {
    const end = Math.min(offset + MAX_RECORDS_PIECE, message.byteLength);
    const piece = new Uint8Array(end - offset + 1);
    piece[0] = end === message.byteLength ? recordsPiece.last : recordsPiece.more;
    piece.set(message.subarray(offset, end), 1);
    pieces.push(piece);
  }
  return pieces;
}

/** Reassembles continuation request frames into an upstream message: throws on invalid leading byte, empty piece, or exceeding max message size (caller closes the tunnel). */
export class RecordsMessageAssembler {
  #parts: Uint8Array[] = [];
  #length = 0;

  /** Receive one piece; returns the assembled message when the last piece arrives. */
  push(piece: Uint8Array): Uint8Array<ArrayBuffer> | undefined {
    const flag = piece[0];
    if ((flag !== recordsPiece.more && flag !== recordsPiece.last) || piece.byteLength < 2)
      throw new Error("Invalid terminal records piece.");
    const body = piece.subarray(1);
    if (this.#length + body.byteLength > MAX_RELAY_RECORDS_MESSAGE)
      throw new Error("Terminal records message is too large.");
    this.#parts.push(body);
    this.#length += body.byteLength;
    if (flag === recordsPiece.more) return undefined;
    const message = new Uint8Array(this.#length);
    let offset = 0;
    for (const part of this.#parts) {
      message.set(part, offset);
      offset += part.byteLength;
    }
    this.#parts = [];
    this.#length = 0;
    return message;
  }
}
