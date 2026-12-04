import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";

import { accessSessionCookie } from "@sigo/access/server";
import { TERMINAL_RECORDS_PATH, TERMINAL_RECORDS_PROTOCOL } from "@sigo/terminals/contract";

import { ownerAccess, type ApiCaller, type ApiOptions } from "./api-context.ts";
import { deviceAccess } from "./device-api.ts";
import type { TerminalDataChannels } from "./terminal-data-channel.ts";
import {
  acceptWebSocket,
  offeredProtocols,
  refuseUpgrade,
  upgradeRefusal,
} from "./websocket-server.ts";

// Terminal data channel entry point on the local listener (SIGO-284): upgrades `GET /api/terminal/records`
// to WebSocket, requiring subprotocol `sigo.terminal-records.v1`. Caller identification matches the HTTP API:
// Local owner via local cookie; Trusted device via the Relay tunnel using the AccessSession cookie plus a
// `proof` query parameter carrying an `observe`-purpose proof-of-possession (base64url-encoded JSON, since
// WebSocket handshakes have no body). Host / Origin are verified like non-GET requests to block cross-site WebSockets.

/** Max size of a single WebSocket message: allows batching multiple records while keeping messages bounded. */
const MAX_MESSAGE_BYTES = 1024 * 1024;

export interface RecordsUpgradeOptions {
  channels: TerminalDataChannels;
  api: Pick<ApiOptions, "access" | "watchCore" | "origin">;
  /** Host / Origin rules on the local listener (`loopbackRefusal` invoked as a non-GET request). */
  refusal(request: IncomingMessage): string | undefined;
  /** Identifies the caller: Trusted device if arriving via Relay tunnel, otherwise Local owner cookie; undefined if neither. */
  caller(request: IncomingMessage): ApiCaller | undefined;
}

/** Local listener `upgrade` handler; non-data-channel upgrades always return 404. */
export function handleRecordsUpgrade(
  request: IncomingMessage,
  socket: Duplex,
  head: Buffer,
  options: RecordsUpgradeOptions,
): void {
  socket.on("error", () => socket.destroy());
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  if (url.pathname !== TERMINAL_RECORDS_PATH) return refuseUpgrade(socket, 404, "not_found");
  const invalid = upgradeRefusal(request);
  if (invalid) return refuseUpgrade(socket, 400, invalid);
  const refusal = options.refusal(request);
  if (refusal) return refuseUpgrade(socket, 403, refusal);
  const caller = options.caller(request);
  if (!caller) return refuseUpgrade(socket, 403, "local_owner_required");
  if (!offeredProtocols(request).includes(TERMINAL_RECORDS_PROTOCOL))
    return refuseUpgrade(socket, 426, "terminal_records_protocol_mismatch");

  const access =
    caller.kind === "owner"
      ? ownerAccess(caller, options.api)
      : deviceAccess({
          options: options.api,
          session: accessSessionCookie(options.api.origin).read(request.headers.cookie),
        });
  const denied = options.channels.authorize(access, readProof(url.searchParams.get("proof")));
  if (denied)
    return refuseUpgrade(
      socket,
      denied === "session_required" ? 401 : denied === "invalid_proof" ? 403 : 400,
      denied,
    );

  acceptWebSocket(request, socket, head, TERMINAL_RECORDS_PROTOCOL, MAX_MESSAGE_BYTES, (ws) => {
    const channel = options.channels.open(access, {
      send: (bytes) => ws.send(bytes),
      drained: () => ws.drained(),
      close: (reason) => ws.close(reason === "protocol_error" ? 1002 : 1000, reason),
    });
    return { message: (data) => channel.receive(data), close: () => channel.close() };
  });
}

/** Proof in query string: base64url-encoded JSON; invalid values are treated as missing (Access returns invalid_request). */
function readProof(value: string | null): unknown {
  if (!value) return undefined;
  try {
    return JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
  } catch {
    return undefined;
  }
}
