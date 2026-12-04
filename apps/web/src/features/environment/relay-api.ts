import { requestThroughRelay } from "@sigo/relay/client";
import type { TunnelRequest } from "@sigo/relay/contract";

import { pageOrigin } from "../account/page-location.ts";
import {
  relaySessionKey,
  type RemoteConnection,
  type RemoteEnvironment,
} from "./remote-connection.ts";

/**
 * Remote environment fetch: opens an end-to-end encrypted tunnel via Relay for each `/api/*` request (@sigo/relay/client).
 * AccessSession is returned in the encrypted response header and stored in this tab without passing through Relay in plaintext.
 */
export function createRelayFetch(
  { service, environmentId }: RemoteEnvironment,
  connection: RemoteConnection,
): typeof fetch {
  const sessionKey = relaySessionKey({ service, environmentId });
  return async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (
      request.method !== "POST" ||
      url.origin !== pageOrigin() ||
      !url.pathname.startsWith("/api/") ||
      url.search
    )
      throw new Error("Missing remote environment connection.");
    const [pin, credential] = await Promise.all([connection.pin(), connection.credential()]);
    const payload: TunnelRequest = {
      path: url.pathname,
      body: await request.text(),
      session: sessionStorage.getItem(sessionKey),
    };
    const response = await requestThroughRelay(
      {
        service,
        environmentId,
        pin,
        credential,
        openSocket: (socketUrl, protocols) => new WebSocket(socketUrl, protocols),
      },
      payload,
      request.signal,
    );
    const { head, body } = response;
    if (head.session === null) sessionStorage.removeItem(sessionKey);
    else if (head.session !== undefined) sessionStorage.setItem(sessionKey, head.session);
    const stream = new ReadableStream<Uint8Array<ArrayBuffer>>({
      async pull(controller) {
        try {
          const next = await body.next();
          if (next.done) controller.close();
          else controller.enqueue(next.value);
        } catch (error) {
          controller.error(error);
        }
      },
      cancel() {
        response.close();
      },
    });
    return new Response(stream, {
      status: head.status,
      headers: { "Content-Type": head.contentType, "Cache-Control": "no-store" },
    });
  };
}
