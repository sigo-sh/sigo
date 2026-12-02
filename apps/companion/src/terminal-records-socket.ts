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

// 本机监听上的终端数据通道入口（SIGO-284）：`GET /api/terminal/records` 升级为 WebSocket，
// 子协议必须是 `sigo.terminal-records.v1`。调用方与 HTTP API 同一套识别：本机主人凭本机 cookie；
// 中继隧道转入的受信设备凭 AccessSession cookie，并在查询串 `proof` 里带 `observe` 用途的持钥证明
// （base64url 编码的 JSON，握手没有请求体）。Host / Origin 按非 GET 请求核对，挡跨站 WebSocket。

/** 一条 WebSocket 消息的上限：可以批量带多条记录，但不无限大。 */
const MAX_MESSAGE_BYTES = 1024 * 1024;

export interface RecordsUpgradeOptions {
  channels: TerminalDataChannels;
  api: Pick<ApiOptions, "access" | "watchCore" | "origin">;
  /** 本机监听的 Host / Origin 规则（`loopbackRefusal` 按非 GET 请求调用）。 */
  refusal(request: IncomingMessage): string | undefined;
  /** 识别调用方：中继隧道转入为受信设备，否则看本机主人 cookie；都不是为 undefined。 */
  caller(request: IncomingMessage): ApiCaller | undefined;
}

/** 本机监听的 `upgrade` 事件入口；不是数据通道的升级一律 404。 */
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
          request,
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

/** 查询串里的证明：base64url 编码的 JSON；解不开按没有证明处理（由 Access 判 invalid_request）。 */
function readProof(value: string | null): unknown {
  if (!value) return undefined;
  try {
    return JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
  } catch {
    return undefined;
  }
}
