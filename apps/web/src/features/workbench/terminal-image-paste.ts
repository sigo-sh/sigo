import { ImageUploadError, uploadTerminalImage } from "@sigo/terminals/client";
import {
  TERMINAL_IMAGE_HTTP_FINISH_TIMEOUT_MS,
  TERMINAL_IMAGE_PASTE_PATH,
  terminalImageWriteSchema,
  type ControlVersion,
  type TerminalGrid,
} from "@sigo/terminals/contract";
import { HTTPError } from "ky";
import { z } from "zod";

import type { EnvironmentClient } from "../environment/environment-api.ts";

const uploadError = z.object({ error: z.string() });

async function httpResult<T>(request: PromiseLike<T>): Promise<T> {
  try {
    return await request;
  } catch (error) {
    if (!(error instanceof HTTPError)) throw error;
    const code = uploadError.safeParse(await error.response.json().catch(() => undefined)).data
      ?.error;
    throw new ImageUploadError(error.response.status, code);
  }
}

export function pasteTerminalImage(
  client: EnvironmentClient,
  version: ControlVersion & { visibilityRevision: number; attachment: string },
  image: Blob,
  prepare: () => { bracketed: boolean; grid: TerminalGrid } | undefined,
  signal: AbortSignal,
) {
  return uploadTerminalImage(
    async (transfer) => {
      if (client.target.via === "relay")
        return (await import("./terminal-image-relay.ts")).openRelayImageUpload(client, signal);
      let begun = false;
      let finished = false;
      return {
        async post(command) {
          begun = true;
          await httpResult(client.api.post(TERMINAL_IMAGE_PASTE_PATH, { json: command, signal }));
        },
        async finish(command, beforeSend) {
          const reply = await httpResult(
            client.api
              .post(TERMINAL_IMAGE_PASTE_PATH, {
                json: command,
                signal,
                timeout: TERMINAL_IMAGE_HTTP_FINISH_TIMEOUT_MS,
                fetch: async (request, options) => {
                  if (request instanceof Request) request.signal.throwIfAborted();
                  beforeSend();
                  return globalThis.fetch(request, options);
                },
              })
              .json(),
          );
          const { result } = terminalImageWriteSchema.parse(reply);
          finished = true;
          return result;
        },
        close() {
          if (begun && !finished)
            void client.api
              .post(TERMINAL_IMAGE_PASTE_PATH, {
                json: { transfer, kind: "cancel" },
                signal: AbortSignal.timeout(5_000),
              })
              .catch(() => undefined);
        },
      };
    },
    version,
    {
      size: image.size,
      type: image.type,
      async readChunk(start, end) {
        return new Uint8Array(await image.slice(start, end).arrayBuffer());
      },
    },
    prepare,
    signal,
  );
}
