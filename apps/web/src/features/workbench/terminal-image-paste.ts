import {
  MAX_TERMINAL_IMAGE_BYTES,
  TERMINAL_IMAGE_CHUNK_BYTES,
  TERMINAL_IMAGE_PASTE_PATH,
  terminalImageReceiptSchema,
} from "@sigo/terminals/contract";
import { HTTPError } from "ky";

import type { EnvironmentClient } from "../environment/environment-api.ts";

export class ImagePasteFailure extends Error {}

type Version = { streamId: string; generation: string; visibilityRevision: number };

function pathText(path: string, platform: "posix" | "windows") {
  // 路径作为一个参数插入，保留空格、Unicode 和平台上的分隔符。
  if (platform === "windows") return `"${path.replaceAll('"', '""')}"`;
  return `'${path.replaceAll("'", "'\\''")}'`;
}

export async function uploadTerminalImage(
  client: EnvironmentClient,
  version: Version,
  image: Blob,
  signal: AbortSignal,
) {
  if (image.size > MAX_TERMINAL_IMAGE_BYTES)
    throw new ImagePasteFailure("未能上传图片。单张图片不能超过 8 MiB。");
  if (!image.size) throw new ImagePasteFailure("未能上传图片。剪贴板中的图片为空。");
  const transfer = crypto.randomUUID();
  const post = (command: object, signal?: AbortSignal) =>
    client.api.post(TERMINAL_IMAGE_PASTE_PATH, {
      json: { transfer, ...command },
      ...(signal && { signal }),
    });
  let begun = false;
  let finished = false;
  try {
    for (let offset = 0; offset < image.size; offset += TERMINAL_IMAGE_CHUNK_BYTES) {
      const bytes = new Uint8Array(
        await image.slice(offset, offset + TERMINAL_IMAGE_CHUNK_BYTES).arrayBuffer(),
      );
      signal.throwIfAborted();
      const data = btoa(String.fromCharCode(...bytes));
      if (offset === 0) {
        begun = true;
        await post(
          { kind: "begin", ...version, type: image.type, bytes: image.size, data },
          signal,
        );
      } else {
        await post({ kind: "chunk", offset, data }, signal);
      }
    }
    const result = await post({ kind: "finish" }, signal).json();
    const { path, platform } = terminalImageReceiptSchema.parse(result);
    finished = true;
    return pathText(path, platform);
  } catch (error) {
    if (error instanceof HTTPError && error.response.status === 400)
      throw new ImagePasteFailure("未能上传图片。图片格式无效或不受支持。");
    throw error;
  } finally {
    if (begun && !finished)
      void post({ kind: "cancel" }, AbortSignal.timeout(5_000)).catch(() => undefined);
  }
}
