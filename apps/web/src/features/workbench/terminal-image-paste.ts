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
  const remote =
    client.target.via === "relay" ? await import("./terminal-image-relay.ts") : undefined;
  const relay = remote && (await remote.openRelayImageUpload(client, signal));
  async function upload(command: object) {
    if (!relay) {
      await post(command, signal);
      return;
    }
    if ((await relay.post({ transfer, ...command })).status !== 204)
      throw new Error("Invalid image chunk receipt.");
  }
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
        await upload({ kind: "begin", ...version, type: image.type, bytes: image.size, data });
      } else {
        await upload({ kind: "chunk", offset, data });
      }
    }
    const target = prepare();
    if (!target) throw new ImagePasteFailure("未能粘贴图片。终端状态已变化，请重试。");
    const command = { kind: "finish", ...target };
    const onCommit = () => {
      signal.throwIfAborted();
      committing = true;
    };
    if (!relay) onCommit();
    const result = relay
      ? terminalImageWriteSchema.parse(await relay.post({ transfer, ...command }, onCommit))
      : terminalImageWriteSchema.parse(await post(command, signal).json());
    finished = true;
    return result.result;
  } catch (error) {
    const status =
      error instanceof HTTPError
        ? error.response.status
        : remote && error instanceof remote.RelayImageError
          ? error.status
          : undefined;
    if (committing && (relay || !signal.aborted) && (status === undefined || status >= 500))
      return "unknown";
    if (status === 400) throw new ImagePasteFailure("未能上传图片。图片格式无效或不受支持。");
    throw error;
  } finally {
    if (relay) relay.close();
    else if (begun && !finished)
      void post({ kind: "cancel" }, AbortSignal.timeout(5_000)).catch(() => undefined);
  }
}
