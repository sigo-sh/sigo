import {
  openCoreFileTransfer,
  putMachineTerminalFile,
  type CoreFileTransfer,
} from "@sigo/environment/server";
import {
  openHostAttachment,
  type HostAttachment,
  type LoadedTerminalHost,
} from "@sigo/terminal-host/node";
import {
  TERMINAL_IMAGE_CHUNK_BYTES,
  TERMINAL_IMAGE_HTTP_FINISH_TIMEOUT_MS,
  TERMINAL_IMAGE_MACHINE_PUT_TIMEOUT_MS,
  terminalImageUploadSchema,
  type TerminalImageType,
} from "@sigo/terminals/contract";
import type { TerminalControl } from "@sigo/terminals/server";
import type { z } from "zod";

import type { ApiOptions } from "./api-context.ts";
import { terminalImagePathArgument, writeTerminalImage } from "./terminal-image-write.ts";
import type { WorkbenchAccess } from "./workbench.ts";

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
  route: HostAttachment;
  scope: string;
  version: Pick<Start, "streamId" | "generation" | "visibilityRevision" | "type">;
  bytes: Buffer;
  file?: CoreFileTransfer;
  offset: number;
  busy: boolean;
  uploadTimer?: ReturnType<typeof setTimeout>;
}

export function imageUploadError(status: number, error: string): { status: number; error: string } {
  return { status, error };
}

interface UploadContext {
  access: WorkbenchAccess;
  options: Pick<ApiOptions, "coreSessions" | "terminalControl" | "screens">;
  scope: string;
  signal: AbortSignal;
  /** 中继每次上传只有一条隧道，本机分块由各自的 HTTP 请求承载。 */
  tunnel?: string;
}

type UploadReply =
  | { status: number; error: string }
  | { status: 204 }
  | { status: 200; result: Awaited<ReturnType<typeof writeTerminalImage>> };

/** 图片落盘与路径提交共用原实例附着和 Companion 的输入仲裁。 */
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

  available(): boolean {
    const host = this.#host();
    return host.kind === "loaded" && typeof host.native.validateClipboardImage === "function";
  }

  async handle(context: UploadContext, command: Command): Promise<UploadReply> {
    const { access, scope, signal, tunnel } = context;
    if (signal.aborted || !access.active() || !access.mayControl())
      return imageUploadError(403, "control_denied");
    const key = JSON.stringify([access.controlScopeId, tunnel, command.transfer]);
    const current = this.#uploads.get(key);
    const now = Date.now();
    for (const [id, until] of this.#canceled) if (until <= now) this.#canceled.delete(id);
    if (command.kind === "cancel") {
      current?.controller.abort();
      if (!tunnel) {
        if (this.#canceled.has(key) || this.#canceled.size < MAX_CANCELLATIONS)
          this.#canceled.set(key, now + TRANSFER_TIMEOUT_MS);
        else this.#saturatedUntil = now + TRANSFER_TIMEOUT_MS;
      }
      return { status: 204 };
    }
    if (command.kind === "begin") {
      if (!this.available()) return imageUploadError(503, "image_host_unavailable");
      if (current || this.#canceled.has(key)) return imageUploadError(409, "transfer_unavailable");
      if (this.#saturatedUntil > now || this.#uploads.size >= MAX_TRANSFERS)
        return imageUploadError(429, "transfer_limit");
      return this.#begin(context, key, command);
    }
    if (!current) return imageUploadError(409, "transfer_unavailable");
    if (current.scope !== scope) {
      current.controller.abort();
      return imageUploadError(409, "image_target_unavailable");
    }
    if (current.busy) return imageUploadError(409, "transfer_unavailable");
    current.busy = true;
    if (command.kind === "finish") {
      clearTimeout(current.uploadTimer);
      current.uploadTimer = setTimeout(
        () => current.controller.abort(),
        TERMINAL_IMAGE_HTTP_FINISH_TIMEOUT_MS,
      );
    }
    const cancel = () => current.controller.abort();
    signal.addEventListener("abort", cancel, { once: true });
    try {
      const reply =
        command.kind === "chunk"
          ? await this.#chunk(current, command)
          : await this.#finish(context, current, command);
      if (reply.status >= 400) cancel();
      return reply;
    } catch {
      cancel();
      return imageUploadError(409, "image_upload_failed");
    } finally {
      current.busy = false;
      signal.removeEventListener("abort", cancel);
      if (command.kind === "finish") cancel();
      if (current.controller.signal.aborted) this.#uploads.delete(key);
    }
  }

  async #chunk(state: Upload, command: Extract<Command, { kind: "chunk" }>): Promise<UploadReply> {
    const data = Buffer.from(command.data, "base64");
    if (command.offset !== state.offset || !this.#validChunk(state, data))
      return imageUploadError(400, "invalid_image_chunk");
    await this.#append(state, data);
    return { status: 204 };
  }

  async #finish(
    context: UploadContext,
    state: Upload,
    command: Extract<Command, { kind: "finish" }>,
  ): Promise<UploadReply> {
    const { access, options } = context;
    const host = this.#host();
    if (host.kind !== "loaded" || !host.native.validateClipboardImage)
      return imageUploadError(503, "image_host_unavailable");
    if (
      state.offset !== state.bytes.length ||
      !(await host.native.validateClipboardImage(state.bytes, state.version.type))
    )
      return imageUploadError(400, "invalid_image_format");
    const signal = state.controller.signal;
    signal.throwIfAborted();
    const { route } = state;
    // 本机 HTTP 的机器目标到 finish 才开始跨机传输，改由落盘与 Host 各自的时限约束。
    const putDeadline = route.machine
      ? AbortSignal.timeout(TERMINAL_IMAGE_MACHINE_PUT_TIMEOUT_MS)
      : signal;
    const file = route.machine
      ? await putMachineTerminalFile(
          route.socket,
          { ...route, hostCoreId: route.machine.hostCoreId, machineName: route.machine.name },
          `sigo-clipboard.${extensions[state.version.type]}`,
          state.bytes,
          AbortSignal.any([signal, putDeadline]),
        ).catch((error: unknown) => {
          if (putDeadline.aborted && !signal.aborted) return "timeout" as const;
          throw error;
        })
      : await state.file?.finish();
    if (file === "timeout") return imageUploadError(409, "image_machine_put_timeout");
    if (!file)
      return imageUploadError(
        409,
        route.machine ? "image_machine_target_unavailable" : "image_upload_failed",
      );
    const argument = terminalImagePathArgument(file.path, file.foreground);
    if (!argument) return imageUploadError(409, "image_path_invalid");
    const result = await writeTerminalImage(
      host.native,
      state.route,
      command.grid,
      command.bracketed,
      argument,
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
    return { status: 200, result };
  }

  async #begin(context: UploadContext, key: string, command: Start): Promise<UploadReply> {
    const { access, options, scope, signal, tunnel } = context;
    const data = Buffer.from(command.data, "base64");
    if (data.length !== Math.min(command.bytes, TERMINAL_IMAGE_CHUNK_BYTES))
      return imageUploadError(400, "invalid_image_chunk");
    const attachment =
      tunnel && command.attachment
        ? options.screens?.imageAttachment(access, command.attachment)
        : undefined;
    if (tunnel && command.attachment && !attachment)
      return imageUploadError(409, "image_target_unavailable");
    const route = command.attachment
      ? openHostAttachment(
          attachment?.proof ?? command.attachment,
          this.#secret(),
          attachment?.scope ?? scope,
        )
      : tunnel && access.relay
        ? options.terminalControl.imageObservationRoute(access.controlScopeId, command)
        : undefined;
    if (!route) return imageUploadError(409, "image_target_unavailable");
    const controller = new AbortController();
    const binding = options.terminalControl.bindImagePaste(
      access.controlScopeId,
      command,
      controller,
    );
    if (!binding) return imageUploadError(409, "control_changed");
    const state: Upload = {
      controller,
      binding,
      route,
      scope,
      version: {
        streamId: command.streamId,
        generation: command.generation,
        visibilityRevision: command.visibilityRevision,
        type: command.type,
      },
      bytes: Buffer.allocUnsafe(command.bytes),
      offset: 0,
      busy: true,
    };
    this.#uploads.set(key, state);
    if (!tunnel) state.uploadTimer = setTimeout(() => controller.abort(), TRANSFER_TIMEOUT_MS);
    controller.signal.addEventListener(
      "abort",
      () => {
        // 解码期间取消会立即关闭文件通道，缓冲区名额等本次异步操作退出再归还。
        if (!state.busy) this.#uploads.delete(key);
        binding.release();
        clearTimeout(state.uploadTimer);
        state.file?.close();
      },
      { once: true },
    );
    const unwatch = access.watch(controller);
    if (controller.signal.aborted) {
      unwatch();
      this.#uploads.delete(key);
      return imageUploadError(403, "control_denied");
    }
    controller.signal.addEventListener("abort", unwatch, { once: true });
    const lifetime = attachment ? AbortSignal.any([signal, attachment.signal]) : signal;
    const cancel = () => controller.abort();
    controller.signal.addEventListener(
      "abort",
      () => lifetime.removeEventListener("abort", cancel),
      { once: true },
    );
    if (lifetime.aborted) cancel();
    else lifetime.addEventListener("abort", cancel, { once: true });
    try {
      const { reference } = binding;
      if (
        reference.coreId !== route.coreId ||
        reference.address !== route.address ||
        !(await options.coreSessions.sockets()).includes(route.socket)
      ) {
        cancel();
        return imageUploadError(409, "image_target_unavailable");
      }
      if (!route.machine)
        state.file = await openCoreFileTransfer(
          route.socket,
          route.coreId,
          route.address,
          `sigo-clipboard.${extensions[command.type]}`,
          command.bytes,
          route,
          controller.signal,
        );
      await this.#append(state, data);
      return { status: 204 };
    } catch {
      cancel();
      return imageUploadError(409, "image_upload_failed");
    } finally {
      state.busy = false;
      if (controller.signal.aborted) this.#uploads.delete(key);
      if (!tunnel) lifetime.removeEventListener("abort", cancel);
    }
  }

  #validChunk(state: Upload, data: Buffer) {
    const remaining = state.bytes.length - state.offset;
    return remaining > 0 && data.length === Math.min(remaining, TERMINAL_IMAGE_CHUNK_BYTES);
  }

  async #append(state: Upload, data: Buffer) {
    await state.file?.chunk(state.offset, data);
    data.copy(state.bytes, state.offset);
    state.offset += data.length;
  }
}
