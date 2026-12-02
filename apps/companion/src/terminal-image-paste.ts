import type { CoreSession } from "@sigo/environment/server";
import {
  TERMINAL_IMAGE_CHUNK_BYTES,
  terminalImageReceiptSchema,
  terminalImageUploadSchema,
  type TerminalImageType,
} from "@sigo/terminals/contract";
import { findLiveTerminal } from "@sigo/terminals/server";
import type { z } from "zod";

import type { OwnerContext } from "./api-context.ts";
import { reject, send } from "./http-io.ts";

type Command = z.infer<typeof terminalImageUploadSchema>;
type FileTransfer = Awaited<ReturnType<NonNullable<CoreSession["openFileTransfer"]>>>;
const MAX_TRANSFERS = 16;
const TRANSFER_TIMEOUT_MS = 30_000;

function imageExtension(type: TerminalImageType, data: Buffer, bytes: number) {
  const start = data.subarray(0, 16);
  switch (type) {
    case "image/png":
      return bytes >= 45 && start.toString("hex") === "89504e470d0a1a0a0000000d49484452"
        ? "png"
        : undefined;
    case "image/jpeg":
      return bytes >= 4 && start.subarray(0, 3).toString("hex") === "ffd8ff" ? "jpg" : undefined;
    case "image/gif":
      return bytes >= 14 && ["GIF87a", "GIF89a"].includes(start.toString("ascii", 0, 6))
        ? "gif"
        : undefined;
    case "image/webp":
      return start.length >= 16 &&
        start.toString("ascii", 0, 4) === "RIFF" &&
        start.readUInt32LE(4) === bytes - 8 &&
        start.toString("ascii", 8, 12) === "WEBP" &&
        ["VP8 ", "VP8L", "VP8X"].includes(start.toString("ascii", 12, 16))
        ? "webp"
        : undefined;
  }
}

function completeImage(type: TerminalImageType, tail: Buffer) {
  switch (type) {
    case "image/png":
      return tail.subarray(-12).toString("hex") === "0000000049454e44ae426082";
    case "image/jpeg":
      return tail.subarray(-2).toString("hex") === "ffd9";
    case "image/gif":
      return tail.at(-1) === 0x3b;
    case "image/webp":
      // RIFF 在开始时已声明与整份请求相同的长度。
      return true;
  }
}

interface Upload {
  controller: AbortController;
  bytes: number;
  type: TerminalImageType;
  file?: FileTransfer;
  offset: number;
  tail: Buffer;
  busy: boolean;
}

/** 只装配本机主人路由。协议命令和 core 文件能力独立于 HTTP 调用方。 */
export class TerminalImagePastes {
  readonly #uploads = new Map<string, Upload>();

  async handle(context: OwnerContext, body: unknown): Promise<void> {
    const { access, response } = context;
    if (!access.active() || !access.mayControl()) return reject(response, 403, "control_denied");
    const parsed = terminalImageUploadSchema.safeParse(body);
    if (!parsed.success) return reject(response, 400, "invalid_image_request");
    const command = parsed.data;
    const key = JSON.stringify([access.controlScopeId, command.transfer]);
    const current = this.#uploads.get(key);
    if (command.kind === "cancel") {
      current?.controller.abort();
      response.writeHead(204).end();
      return;
    }
    if (command.kind === "begin") {
      if (current) return reject(response, 409, "transfer_exists");
      return this.#begin(context, key, command);
    }
    if (!current?.file || current.busy) return reject(response, 409, "transfer_unavailable");
    const upload = { state: current, file: current.file };
    current.busy = true;
    try {
      if (command.kind === "chunk") {
        const data = Buffer.from(command.data, "base64");
        if (command.offset !== current.offset || !this.#validChunk(current, data)) {
          return reject(response, 400, "invalid_image_chunk");
        }
        await this.#append(upload, data);
        response.writeHead(204).end();
        return;
      }
      if (current.offset !== current.bytes || !completeImage(current.type, current.tail))
        return reject(response, 400, "invalid_image_format");
      const path = await upload.file.finish();
      const receipt = terminalImageReceiptSchema.parse({
        path,
        platform: process.platform === "win32" ? "windows" : "posix",
      });
      send(response, 200, receipt);
    } catch {
      reject(response, 409, "image_upload_failed");
    } finally {
      current.busy = false;
      if (command.kind === "finish" || response.statusCode >= 400) current.controller.abort();
    }
  }

  async #begin(context: OwnerContext, key: string, command: Extract<Command, { kind: "begin" }>) {
    const { access, options, response } = context;
    if (this.#uploads.size >= MAX_TRANSFERS) return reject(response, 429, "transfer_limit");
    const data = Buffer.from(command.data, "base64");
    const extension = imageExtension(command.type, data, command.bytes);
    if (!extension || data.length !== Math.min(command.bytes, TERMINAL_IMAGE_CHUNK_BYTES)) {
      return reject(response, 400, "invalid_image_format");
    }
    const controller = new AbortController();
    const binding = options.terminalControl.bindImagePaste(
      access.controlScopeId,
      command,
      controller,
    );
    if (!binding) return reject(response, 409, "control_changed");
    const state: Upload = {
      controller,
      bytes: command.bytes,
      type: command.type,
      offset: 0,
      tail: Buffer.alloc(0),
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
    try {
      const { reference } = binding;
      const core = await findLiveTerminal(
        options.coreSessions,
        options.environmentId,
        reference,
        controller.signal,
      );
      if (!core.openFileTransfer || core.machine || reference.address.includes("/"))
        return reject(response, 409, "image_target_unavailable");
      const file = await core.openFileTransfer(
        reference.address,
        `sigo-clipboard.${extension}`,
        command.bytes,
        controller.signal,
      );
      state.file = file;
      await this.#append({ state, file }, data);
      response.writeHead(204).end();
    } catch {
      reject(response, 409, "image_upload_failed");
    } finally {
      state.busy = false;
      if (response.statusCode >= 400) controller.abort();
    }
  }

  #validChunk(state: Upload, data: Buffer) {
    const remaining = state.bytes - state.offset;
    return remaining > 0 && data.length === Math.min(remaining, TERMINAL_IMAGE_CHUNK_BYTES);
  }

  async #append({ state, file }: { state: Upload; file: FileTransfer }, data: Buffer) {
    await file.chunk(state.offset, data);
    state.offset += data.length;
    state.tail =
      data.length >= 12 ? data.subarray(-12) : Buffer.concat([state.tail, data]).subarray(-12);
  }
}
