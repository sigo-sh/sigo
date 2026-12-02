import { randomUUID } from "node:crypto";
import { once } from "node:events";

import { MAX_RELAY_IMAGE_COMMAND_BYTES, readRelayJsonLines } from "@sigo/relay/contract";
import {
  TERMINAL_IMAGE_HTTP_FINISH_TIMEOUT_MS,
  TERMINAL_IMAGE_REQUEST_BYTES,
  terminalImageUploadSchema,
} from "@sigo/terminals/contract";

import type { DeviceHandler, OwnerHandler } from "./api-context.ts";
import { deviceAccess } from "./device-api.ts";
import { readJson, reject, send } from "./http-io.ts";
import { imageUploadError } from "./terminal-image-paste.ts";

export const localImagePaste: OwnerHandler = async ({ request, response, options, access }) => {
  const { imagePastes } = options;
  if (!imagePastes) return reject(response, 404, "not_found");
  const disconnected = new AbortController();
  response.once("close", () => {
    if (!response.writableFinished) disconnected.abort();
  });
  const header = request.headers["x-sigo-host-attachment-scope"];
  const scope =
    typeof header === "string" && /^desktop:[0-9a-f-]{36}$/u.test(header)
      ? header
      : access.controlScopeId;
  const command = terminalImageUploadSchema.safeParse(
    await readJson(request, TERMINAL_IMAGE_REQUEST_BYTES),
  );
  if (!command.success) return reject(response, 400, "invalid_image_request");
  const { status, ...body } = await imagePastes.handle(
    { access, options, scope, signal: disconnected.signal },
    command.data,
  );
  if (response.destroyed) return;
  if (status === 204) response.writeHead(204).end();
  else send(response, status, body);
};

const RELAY_IMAGE_IDLE_MS = 30_000;
// 逐块确认需要往返。空闲超时回收暂存，绝对上限限制持续发送的会话。
const RELAY_IMAGE_MAX_DURATION_MS = 5 * 60_000;
export const RELAY_IMAGE_REQUEST_TIMEOUT_MS: number =
  RELAY_IMAGE_MAX_DURATION_MS + TERMINAL_IMAGE_HTTP_FINISH_TIMEOUT_MS;

export const relayImagePaste: DeviceHandler = async (context) => {
  const { request, response, options } = context;
  const { imagePastes } = options;
  if (!imagePastes) return reject(response, 404, "not_found");
  const access = deviceAccess(context);
  if (!access.active()) return reject(response, 401, "session_required");
  if (!access.mayControl()) return reject(response, 403, "control_denied");
  if (request.headers["content-type"] !== "application/x-ndjson")
    return reject(response, 400, "invalid_image_request");

  const lifetime = new AbortController();
  const unwatch = access.watch(lifetime);
  if (lifetime.signal.aborted) {
    unwatch();
    return reject(response, 403, "control_denied");
  }
  const idle = setTimeout(() => lifetime.abort(), RELAY_IMAGE_IDLE_MS);
  let deadline = setTimeout(() => lifetime.abort(), RELAY_IMAGE_MAX_DURATION_MS);
  const destroy = () => response.destroy();
  lifetime.signal.addEventListener("abort", destroy, { once: true });
  const close = () => lifetime.abort();
  response.once("close", close);
  const tunnel = randomUUID();
  response
    .writeHead(200, {
      "Content-Type": "application/x-ndjson",
      "Cache-Control": "no-store",
    })
    .flushHeaders();

  try {
    let transfer: string | undefined;
    for await (const value of readRelayJsonLines(
      request.iterator({ destroyOnReturn: false }),
      Math.min(MAX_RELAY_IMAGE_COMMAND_BYTES, TERMINAL_IMAGE_REQUEST_BYTES),
    )) {
      const parsed = terminalImageUploadSchema.safeParse(value);
      const command = parsed.data;
      const valid =
        command &&
        (transfer
          ? command.kind !== "begin" && command.transfer === transfer
          : command.kind === "begin");
      if (valid && command.kind === "finish") {
        clearTimeout(idle);
        clearTimeout(deadline);
        deadline = setTimeout(() => lifetime.abort(), TERMINAL_IMAGE_HTTP_FINISH_TIMEOUT_MS);
      }
      const reply = valid
        ? await imagePastes.handle(
            { access, options, scope: access.controlScopeId, signal: lifetime.signal, tunnel },
            command,
          )
        : imageUploadError(400, "invalid_image_request");
      if (response.destroyed) break;
      if (!response.write(JSON.stringify(reply) + "\n"))
        await once(response, "drain", { signal: lifetime.signal });
      if (!valid || reply.status !== 204 || command.kind === "cancel") break;
      transfer = command.transfer;
      idle.refresh();
    }
    response.end();
  } catch {
    // 畸形、截断或断线不交付剩余内容，清理上传并关闭隧道。
    response.destroy();
  } finally {
    response.off("close", close);
    unwatch();
    clearTimeout(idle);
    clearTimeout(deadline);
    lifetime.signal.removeEventListener("abort", destroy);
    lifetime.abort();
  }
};
