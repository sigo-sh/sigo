import { workbenchProof, type EnvironmentClient } from "./environment-api.ts";
import { isEnvironmentSignedOut } from "./environment-projection.ts";

// Terminal data channel via Relay (ADR-0028, SIGO-293): when the data-channel worker opens transport for a remote
// computer, the main thread prepares tunnel credentials -- the environment public key and JWT from the Account, the
// computer's AccessSession, and a one-time observe proof signed with this device's key (re-signed each time a channel
// opens). The worker opens the tunnel itself so terminal bytes never pass through the main thread. The proof and the
// session handed to the worker come from one lease, so a join elsewhere cannot strand the proof (SIGO-306); on cold start
// a missing session joins here, coalesced with the directory and Inbox joins.

export interface RelayRecordsOffer {
  readonly kind: "relay";
  readonly service: string;
  readonly environmentId: string;
  readonly pin: string;
  readonly credential: string;
  readonly session: string | null;
  readonly proof: string;
}

/** Data-channel credentials for a remote computer; throws if unavailable (expired Account session, missing device key, or challenge failure after revocation). */
export async function relayRecordsOffer(client: EnvironmentClient): Promise<RelayRecordsOffer> {
  const { target, connection } = client;
  if (target.via !== "relay" || !connection) throw new Error("Not a relay computer.");
  const [pin, credential, { proof, lease }] = await Promise.all([
    connection.pin(),
    connection.credential(),
    workbenchProof(client, "observe", undefined, { join: !isEnvironmentSignedOut(client) }),
  ]);
  return {
    kind: "relay",
    service: target.service.href,
    environmentId: target.environmentId,
    pin,
    credential,
    session: lease.session?.session ?? null,
    proof: JSON.stringify(proof),
  };
}
