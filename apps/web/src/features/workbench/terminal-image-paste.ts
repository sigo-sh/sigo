import {
  MAX_TERMINAL_IMAGE_BYTES,
  TERMINAL_IMAGE_CHUNK_BYTES,
  TERMINAL_IMAGE_PASTE_PATH,
  terminalImageWriteSchema,
  type TerminalGrid,
} from "@sigo/terminals/contract";
import { HTTPError } from "ky";

import type { EnvironmentClient } from "../environment/environment-api.ts";

export class ImagePasteFailure extends Error {}

type Version = {
  streamId: string;
  generation: string;
  visibilityRevision: number;
  attachment: string;
};

export async function uploadTerminalImage(
  client: EnvironmentClient,
  version: Version,
  image: Blob,
  prepare: () => { bracketed: boolean; grid: TerminalGrid } | undefined,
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
  let committing = false;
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
    const target = prepare();
    if (!target) throw new ImagePasteFailure("未能粘贴图片。终端状态已变化，请重试。");
    committing = true;
    const result = terminalImageWriteSchema.parse(
      await post({ kind: "finish", ...target }, signal).json(),
    );
    finished = true;
    return result.result;
  } catch (error) {
    if (
      committing &&
      !signal.aborted &&
      (!(error instanceof HTTPError) || error.response.status >= 500)
    )
      return "unknown";
    if (error instanceof HTTPError && error.response.status === 400)
      throw new ImagePasteFailure("未能上传图片。图片格式无效或不受支持。");
    throw error;
  } finally {
    if (begun && !finished)
      void post({ kind: "cancel" }, AbortSignal.timeout(5_000)).catch(() => undefined);
  }
}
