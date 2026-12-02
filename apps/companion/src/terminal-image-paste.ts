import { openCoreFileTransfer, type CoreFileTransfer } from "@sigo/environment/server";
import {
  openHostAttachment,
  type DirectAttachment,
  type LoadedTerminalHost,
} from "@sigo/terminal-host/node";
import {
  TERMINAL_IMAGE_CHUNK_BYTES,
  terminalImageUploadSchema,
  type TerminalImageType,
} from "@sigo/terminals/contract";
import type { TerminalControl } from "@sigo/terminals/server";
import type { z } from "zod";

import type { OwnerContext } from "./api-context.ts";
import { reject, send } from "./http-io.ts";
import { writeTerminalImage } from "./terminal-image-write.ts";

type Command = z.infer<typeof terminalImageUploadSchema>;
type Start = Extract<Command, { kind: "begin" }>;
type Binding = NonNullable<ReturnType<TerminalControl["bindImagePaste"]>>;
const MAX_TRANSFERS = 16;
const TRANSFER_TIMEOUT_MS = 30_000;
const MAX_CANCELLATIONS = 512;

const extensions = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
} satisfies Record<TerminalImageType, string>;

interface Upload {
  controller: AbortController;
  binding: Binding;
  route: DirectAttachment;
  scope: string;
  version: Start;
  bytes: Buffer;
  file?: CoreFileTransfer;
  offset: number;
  busy: boolean;
}

function cancelOnDisconnect(context: OwnerContext, controller: AbortController) {
  const { response } = context;
  if (response.destroyed) controller.abort();
  else
    response.once("close", () => {
      if (!response.writableFinished) controller.abort();
    });
}

function attachmentScope(context: OwnerContext): string {
  const header = context.request.headers["x-sigo-host-attachment-scope"];
  return typeof header === "string" && /^desktop:[0-9a-f-]{36}$/u.test(header)
    ? header
    : context.access.controlScopeId;
}

/** 本机图片传输。只在已证明的实际直连路由上落盘，在 Companion 的输入仲裁里提交。 */
export class TerminalImagePastes {
  readonly #uploads = new Map<string, Upload>();
  readonly #canceled = new Map<string, number>();
  #saturatedUntil = 0;
  readonly #host: () => LoadedTerminalHost;
  readonly #secret: () => string;

  constructor(host: () => LoadedTerminalHost, secret: () => string) {
    this.#host = host;
    this.#secret = secret;
  }

  async handle(context: OwnerContext, body: unknown): Promise<void> {
    const { access, response } = context;
    if (!access.active() || !access.mayControl()) return reject(response, 403, "control_denied");
    const parsed = terminalImageUploadSchema.safeParse(body);
    if (!parsed.success) return reject(response, 400, "invalid_image_request");
    const command = parsed.data;
    const key = JSON.stringify([access.controlScopeId, command.transfer]);
    const current = this.#uploads.get(key);
    const now = Date.now();
    for (const [id, until] of this.#canceled) if (until <= now) this.#canceled.delete(id);
    if (command.kind === "cancel") {
      current?.controller.abort();
      if (this.#canceled.has(key) || this.#canceled.size < MAX_CANCELLATIONS)
        this.#canceled.set(key, now + TRANSFER_TIMEOUT_MS);
      else this.#saturatedUntil = now + TRANSFER_TIMEOUT_MS;
      response.writeHead(204).end();
      return;
    }
    if (command.kind === "begin") {
      if (response.destroyed) return;
      if (current || this.#canceled.has(key)) return reject(response, 409, "transfer_unavailable");
      if (this.#saturatedUntil > now || this.#uploads.size >= MAX_TRANSFERS)
        return reject(response, 429, "transfer_limit");
      return this.#begin(context, key, command);
    }
    if (!current) return reject(response, 409, "transfer_unavailable");
    if (current.scope !== attachmentScope(context)) {
      current.controller.abort();
      return reject(response, 409, "image_target_unavailable");
    }
    cancelOnDisconnect(context, current.controller);
    if (current.controller.signal.aborted) return;
    if (!current.file || current.busy) return reject(response, 409, "transfer_unavailable");
    current.busy = true;
    try {
      if (command.kind === "chunk") {
        const data = Buffer.from(command.data, "base64");
        if (command.offset !== current.offset || !this.#validChunk(current, data)) {
          return reject(response, 400, "invalid_image_chunk");
        }
        await this.#append(current, current.file, data);
        response.writeHead(204).end();
        return;
      }
      await this.#finish(context, current, current.file, command);
    } catch {
      if (!response.destroyed) reject(response, 409, "image_upload_failed");
    } finally {
      current.busy = false;
      if (command.kind === "finish" || response.statusCode >= 400) current.controller.abort();
    }
  }

  async #finish(
    context: OwnerContext,
    state: Upload,
    file: CoreFileTransfer,
    command: Extract<Command, { kind: "finish" }>,
  ) {
    const { access, options, response } = context;
    const host = this.#host();
    if (host.kind !== "loaded" || !host.native.validateClipboardImage)
      return reject(response, 503, "image_host_unavailable");
    if (
      state.offset !== state.bytes.length ||
      !(await host.native.validateClipboardImage(state.bytes, state.version.type))
    )
      return reject(response, 400, "invalid_image_format");
    const path = await file.finish();
    if (!path || path.length > 4096 || /\p{Cc}/u.test(path))
      return reject(response, 409, "image_upload_failed");
    const signal = state.controller.signal;
    const result = await writeTerminalImage(
      host.native,
      state.route,
      command.grid,
      command.bracketed,
      path,
      signal,
      () => {
        if (signal.aborted || !access.active() || !access.mayControl() || !state.binding.current())
          return;
        state.binding.release();
        const lease = options.terminalControl.claimImagePaste(
          access.controlScopeId,
          state.version,
          state.route,
          access.holder(),
          () => state.controller.abort(),
        );
        if (lease)
          return { ...lease, valid: () => access.active() && access.mayControl() && lease.valid() };
      },
    );
    if (!response.destroyed) send(response, 200, { result });
  }

  async #begin(context: OwnerContext, key: string, command: Start) {
    const { access, options, response } = context;
    const data = Buffer.from(command.data, "base64");
    if (data.length !== Math.min(command.bytes, TERMINAL_IMAGE_CHUNK_BYTES))
      return reject(response, 400, "invalid_image_chunk");
    const scope = attachmentScope(context);
    const route = openHostAttachment(command.attachment, this.#secret(), scope);
    if (!route) return reject(response, 409, "image_target_unavailable");
    const controller = new AbortController();
    const binding = options.terminalControl.bindImagePaste(
      access.controlScopeId,
      command,
      controller,
    );
    if (!binding) return reject(response, 409, "control_changed");
    const state: Upload = {
      controller,
      binding,
      route,
      scope,
      version: command,
      bytes: Buffer.allocUnsafe(command.bytes),
      offset: 0,
      busy: true,
    };
    this.#uploads.set(key, state);
    const unwatch = access.watch(controller);
    const timeout = setTimeout(() => controller.abort(), TRANSFER_TIMEOUT_MS);
    controller.signal.addEventListener(
      "abort",
      () => {
        this.#uploads.delete(key);
        binding.release();
        unwatch();
        clearTimeout(timeout);
        state.file?.close();
      },
      { once: true },
    );
    cancelOnDisconnect(context, controller);
    try {
      const { reference } = binding;
      if (
        reference.coreId !== route.coreId ||
        reference.address !== route.address ||
        !(await options.coreSessions.sockets()).includes(route.socket)
      )
        return reject(response, 409, "image_target_unavailable");
      const file = await openCoreFileTransfer(
        route.socket,
        route.coreId,
        route.address,
        `sigo-clipboard.${extensions[command.type]}`,
        command.bytes,
        route,
        controller.signal,
      );
      state.file = file;
      await this.#append(state, file, data);
      response.writeHead(204).end();
    } catch {
      if (!response.destroyed) reject(response, 409, "image_upload_failed");
    } finally {
      state.busy = false;
      if (response.statusCode >= 400) controller.abort();
    }
  }

  #validChunk(state: Upload, data: Buffer) {
    const remaining = state.bytes.length - state.offset;
    return remaining > 0 && data.length === Math.min(remaining, TERMINAL_IMAGE_CHUNK_BYTES);
  }

  async #append(state: Upload, file: CoreFileTransfer, data: Buffer) {
    await file.chunk(state.offset, data);
    data.copy(state.bytes, state.offset);
    state.offset += data.length;
  }
}
