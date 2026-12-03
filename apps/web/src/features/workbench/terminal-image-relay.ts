import { requestThroughRelay } from "@sigo/relay/client";
import { RELAY_IMAGE_STREAM_PATH } from "@sigo/relay/contract";
import { relayImageUpload } from "@sigo/terminals/client";

import type { EnvironmentClient } from "../environment/environment-api.ts";
import { relaySessionKey } from "../environment/remote-connection.ts";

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
  return relayImageUpload(response);
}
