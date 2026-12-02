import type { RelayTunnelResponse } from "@sigo/relay/client";
import { readRelayJsonLines, RELAY_IMAGE_STREAM_PATH } from "@sigo/relay/contract";
import { z } from "zod";

import type { ControlVersion, PasteResult, TerminalGrid } from "./contract.ts";
import {
  MAX_TERMINAL_IMAGE_BYTES,
  TERMINAL_IMAGE_CHUNK_BYTES,
  terminalImageWriteSchema,
} from "./image-paste-contract.ts";

type ImageWrite = z.infer<typeof terminalImageWriteSchema>["result"];

export interface TerminalImageSource {
  size: number;
  type: string;
  readChunk(start: number, end: number): Uint8Array | Promise<Uint8Array>;
}

export interface TerminalImageUpload {
  post(command: object, beforeSend?: () => void): Promise<void>;
  finish(command: object, beforeSend: () => void): Promise<ImageWrite>;
  close(): void;
}

export class ImagePasteFailure extends Error {}

export class ImageUploadError extends Error {
  readonly status: number;
  readonly code: string | undefined;

  constructor(status: number, code?: string) {
    super("图片上传请求被拒绝。");
    this.status = status;
    this.code = code;
  }
}

export const terminalImageNotice = {
  unavailable: "未能上传图片。当前终端连接尚未就绪或不支持图片粘贴。",
  changed: "未能粘贴图片。终端状态已变化，请重试。",
  unknown: "无法确认图片路径是否送达。请先检查终端。",
  unsent: "图片已上传，但路径没有写入终端。",
  failed: "未能完成图片上传。路径没有写入终端。",
};

const imageNotice = {
  tooLarge: "未能上传图片。单张图片不能超过 8 MiB。",
  empty: "未能上传图片。剪贴板中的图片为空。",
  invalid: "未能上传图片。图片格式无效或不受支持。",
  pathInvalid: "图片已上传，但目标机返回的路径无法粘贴。",
};

/** 发起上传前的大小核对（HTTP 与数据通道共用）。 */
export function checkTerminalImageSize(size: number): void {
  if (size > MAX_TERMINAL_IMAGE_BYTES) throw new ImagePasteFailure(imageNotice.tooLarge);
  if (!size) throw new ImagePasteFailure(imageNotice.empty);
}

/**
 * 数据通道 paste 记录的结果（ADR-0028，SIGO-288）→ 与 HTTP 上传同一组反馈：写入与否按 written / unsent 返回，
 * 上传、格式、路径失败抛 {@link ImagePasteFailure}（文案同 HTTP 路径）。
 */
export function terminalImagePasteResult(result: PasteResult): "written" | "unsent" {
  switch (result) {
    case "done":
      return "written";
    case "rejected":
      return "unsent";
    case "unsupported":
      throw new ImagePasteFailure(terminalImageNotice.unavailable);
    case "invalid":
      throw new ImagePasteFailure(imageNotice.invalid);
    case "path_invalid":
      throw new ImagePasteFailure(imageNotice.pathInvalid);
    case "failed":
      throw new ImagePasteFailure(terminalImageNotice.failed);
  }
}

const relayReceipt = z.union([
  z.object({ status: z.literal(204) }),
  terminalImageWriteSchema.extend({ status: z.literal(200) }),
  z.object({ status: z.number().int().min(400).max(599), error: z.string().max(80) }),
]);

export function relayImageUpload(response: RelayTunnelResponse): TerminalImageUpload {
  if (response.head.status !== 200) {
    response.close();
    throw new ImageUploadError(response.head.status);
  }
  const replies = readRelayJsonLines(response.body, 1024);
  async function send(command: object, beforeSend?: () => void) {
    await response.send(
      { path: RELAY_IMAGE_STREAM_PATH, body: JSON.stringify(command) },
      beforeSend,
    );
    const next = await replies.next();
    if (next.done) throw new Error("缺少图片上传回执。");
    const value = relayReceipt.parse(next.value);
    if ("error" in value) throw new ImageUploadError(value.status, value.error);
    return value;
  }
  return {
    async post(command) {
      if ((await send(command)).status !== 204) throw new Error("图片分块回执无效。");
    },
    async finish(command, beforeSend) {
      const reply = await send(command, beforeSend);
      if (reply.status !== 200) throw new Error("图片写入回执无效。");
      return reply.result;
    },
    close() {
      response.close();
      void replies.return(undefined).catch(() => undefined);
    },
  };
}

export async function uploadTerminalImage(
  open: (transfer: string) => Promise<TerminalImageUpload>,
  version: ControlVersion & { visibilityRevision: number; attachment?: string },
  image: TerminalImageSource,
  prepare: () => { bracketed: boolean; grid: TerminalGrid } | undefined,
  signal: AbortSignal,
  onCommit?: () => void,
): Promise<ImageWrite> {
  checkTerminalImageSize(image.size);
  signal.throwIfAborted();
  const transfer = crypto.randomUUID();
  let upload: TerminalImageUpload | undefined;
  let committing = false;
  try {
    upload = await open(transfer);
    for (let offset = 0; offset < image.size; offset += TERMINAL_IMAGE_CHUNK_BYTES) {
      const bytes = await image.readChunk(offset, offset + TERMINAL_IMAGE_CHUNK_BYTES);
      signal.throwIfAborted();
      const data = btoa(String.fromCharCode(...bytes));
      await upload.post(
        offset === 0
          ? { transfer, kind: "begin", ...version, type: image.type, bytes: image.size, data }
          : { transfer, kind: "chunk", offset, data },
      );
    }
    signal.throwIfAborted();
    const target = prepare();
    if (!target) throw new ImagePasteFailure(terminalImageNotice.changed);
    return await upload.finish({ transfer, kind: "finish", ...target }, () => {
      signal.throwIfAborted();
      if (!prepare()) throw new ImagePasteFailure(terminalImageNotice.changed);
      onCommit?.();
      committing = true;
    });
  } catch (error) {
    const code = error instanceof ImageUploadError ? error.code : undefined;
    if (code === "image_host_unavailable")
      throw new ImagePasteFailure(terminalImageNotice.unavailable);
    const status = error instanceof ImageUploadError ? error.status : undefined;
    if (committing && (status === undefined || status >= 500)) return "unknown";
    if (status === 400) throw new ImagePasteFailure(imageNotice.invalid);
    if (code === "image_machine_target_unavailable")
      throw new ImagePasteFailure("未能上传图片。目标终端已更换或暂时不可用。");
    if (code === "image_machine_put_timeout")
      throw new ImagePasteFailure("目标机图片传输超时。路径没有写入终端。");
    if (code === "image_path_invalid") throw new ImagePasteFailure(imageNotice.pathInvalid);
    throw error;
  } finally {
    upload?.close();
  }
}
