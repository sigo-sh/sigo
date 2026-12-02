import { requestThroughRelay } from "@sigo/relay/client";
import { readRelayJsonLines, RELAY_IMAGE_STREAM_PATH } from "@sigo/relay/contract";
import { terminalImageWriteSchema } from "@sigo/terminals/contract";
import { z } from "zod";

import type { EnvironmentClient } from "../environment/environment-api.ts";
import { relaySessionKey } from "../environment/remote-connection.ts";

const receipt = z.union([
  z.object({ status: z.literal(204) }),
  terminalImageWriteSchema.extend({ status: z.literal(200) }),
  z.object({ status: z.number().int().min(400).max(599), error: z.string().max(80) }),
]);

export class RelayImageError extends Error {
  readonly status: number;
  readonly code: string | undefined;

  constructor(status: number, code?: string) {
    super("Relayed image upload failed.");
    this.status = status;
    this.code = code;
  }
}

export async function openRelayImageUpload(client: EnvironmentClient, signal: AbortSignal) {
  const { target, connection } = client;
  if (target.via !== "relay" || !connection) throw new Error("Missing remote connection.");
  const [pin, credential] = await Promise.all([connection.pin(), connection.credential()]);
  const response = await requestThroughRelay(
    {
      service: target.service,
      environmentId: target.environmentId,
      pin,
      credential,
      openSocket: (url, protocols) => new WebSocket(url, protocols),
    },
    {
      path: RELAY_IMAGE_STREAM_PATH,
      body: "{}",
      session: sessionStorage.getItem(relaySessionKey(target)),
    },
    signal,
  );
  if (response.head.status !== 200) {
    response.close();
    throw new RelayImageError(response.head.status);
  }
  const replies = readRelayJsonLines(response.body, 1024);
  return {
    async post(command: object, beforeSend?: () => void) {
      await response.send(
        { path: RELAY_IMAGE_STREAM_PATH, body: JSON.stringify(command) },
        beforeSend,
      );
      const next = await replies.next();
      if (next.done) throw new Error("Missing image upload receipt.");
      const value = receipt.parse(next.value);
      if ("error" in value) throw new RelayImageError(value.status, value.error);
      return value;
    },
    close() {
      response.close();
      void replies.return(undefined).catch(() => undefined);
    },
  };
}
