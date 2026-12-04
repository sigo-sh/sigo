import { challengeResponseSchema, type ProofPurpose } from "@sigo/access/contract";
import { terminalRerunReceiptSchema, type TerminalReference } from "@sigo/terminals/contract";
import ky, { type KyInstance } from "ky";

import { loadDeviceKey, signChallenge } from "./device-key.ts";
import { remoteConnection, type RelayAccount, type RemoteConnection } from "./remote-connection.ts";

/**
 * Target computer to open in the workbench and how to connect to it (ADR-0014):
 * - `local`: local computer, connecting to the local Companion via same-origin `/api` as the Local owner
 *   without device proof. The local browser sends cookies directly over loopback; same-origin requests
 *   from the desktop window are forwarded to Companion over the workbench protocol (`sigo-local://`);
 * - `relay`: via the selected Service's Relay as a Trusted device; account credentials are provided by
 *   `account` (the browser requests the account Service directly; desktop delegates via the main process, SIGO-167).
 * Derived from route params and router context rather than reading constants from the address bar.
 */
export type EnvironmentTarget =
  | { readonly via: "local"; readonly environmentId: string }
  | {
      readonly via: "relay";
      readonly service: URL;
      readonly environmentId: string;
      readonly account: RelayAccount;
    };

/** Environment client for a computer and its Relay connection material; shared per target (session and tunnel material are cached by target). */
export interface EnvironmentClient {
  readonly target: EnvironmentTarget;
  readonly api: KyInstance;
  /** Environment public key and JWT provided by the account when connecting via Relay; undefined for local. */
  readonly connection: RemoteConnection | undefined;
  /** Scope of the device key in IndexedDB: different Services and Environments see different device public keys. */
  readonly keyScope: string;
}

/** Browser fetch via Relay: opens an end-to-end encrypted tunnel for each `/api/*` request (lazy-loads relay-api). */
function relayFetch(
  remote: { service: URL; environmentId: string },
  connection: RemoteConnection,
): typeof fetch {
  const transport = import("./relay-api.ts").then(({ createRelayFetch }) =>
    createRelayFetch(remote, connection),
  );
  return async (input, init) => (await transport)(input, init);
}

/** Target identity: the same Environment on the same Service shares one client and session. */
export function environmentKey(target: EnvironmentTarget): string {
  if (target.via === "local") return `local:${target.environmentId}`;
  return `browser:${target.service.origin}:${target.environmentId}`;
}

function createClient(target: EnvironmentTarget): EnvironmentClient {
  // Local: same-origin `/api` (browser attaches cookies automatically; desktop forwards via workbench protocol); no device key needed.
  if (target.via === "local")
    return { target, api: ky.create({ retry: 0 }), connection: undefined, keyScope: "local" };
  const connection = remoteConnection(target, target.account);
  return {
    target,
    api: ky.create({ retry: 0, fetch: relayFetch(target, connection) }),
    connection,
    keyScope: `device:${target.service.origin}:${target.environmentId}`,
  };
}

const clients = new Map<string, EnvironmentClient>();

/** Environment client for a computer; preserved across in-app navigation between computers without a full page reload. */
export function environmentClient(target: EnvironmentTarget): EnvironmentClient {
  const key = environmentKey(target);
  let client = clients.get(key);
  if (!client) {
    client = createClient(target);
    clients.set(key, client);
  }
  return client;
}

/** Workbench context required to resolve clients for other computers (satisfied by `Workbench`). */
export interface ComputerScope {
  /** Client for the computer in the main pane. */
  readonly client: EnvironmentClient;
  /** Local Environment ID under a local environment connection. */
  readonly localEnvironmentId: string | undefined;
  /** Service used to open other computers via Relay: selected Service in browser, or configured account Service on desktop. */
  readonly service: URL | undefined;
  /** Source of account credentials when opening other computers via Relay; undefined if no Service is configured. */
  readonly relayAccount: RelayAccount | undefined;
}

/**
 * Resolves a computer's client when grouping by computer in the sidebar: local uses same-origin `/api`
 * (shared between desktop and local browser), while other computers under the account use the web Relay
 * client (ADR-0014, shared between desktop and local browser). Hosted web opens one computer per page (the main one).
 */
export function computerClient(scope: ComputerScope, environmentId: string): EnvironmentClient {
  const current = scope.client;
  if (environmentId === current.target.environmentId) return current;
  if (environmentId === scope.localEnvironmentId)
    return environmentClient({ via: "local", environmentId });
  if (scope.localEnvironmentId !== undefined && scope.service && scope.relayAccount)
    return environmentClient({
      via: "relay",
      service: scope.service,
      environmentId,
      account: scope.relayAccount,
    });
  return current;
}

export async function proveDevice(
  client: EnvironmentClient,
  purpose: ProofPurpose,
  key: CryptoKeyPair,
  signal?: AbortSignal,
  /** `grant` purpose must include a device commitment (see `commitGrant`). */
  commitment?: string,
) {
  const reply = await client.api
    .post("/api/challenge", {
      json: { purpose, ...(commitment && { commitment }) },
      ...(signal && { signal }),
    })
    .json();
  const { challenge } = challengeResponseSchema.parse(reply);
  return signChallenge(key, purpose, challenge);
}

/** Key-possession proof for workbench requests: not needed for Local owner; signed via Relay with this device's key on the target Environment. */
export async function workbenchProof(
  client: EnvironmentClient,
  purpose: "directory" | "layout-read" | "layout-edit" | "observe" | "inbox",
  signal?: AbortSignal,
) {
  if (client.target.via !== "relay") return {};
  const key = await loadDeviceKey(client.keyScope);
  if (!key) throw new Error("Missing device key.");
  return proveDevice(client, purpose, key, signal);
}

/** Reruns an exited program: the Environment starts a new terminal and updates the layout pane to display it, returning the new terminal address. */
export async function rerunTerminal(
  client: EnvironmentClient,
  reference: TerminalReference,
  signal?: AbortSignal,
) {
  const proof = await workbenchProof(client, "layout-edit", signal);
  const reply = await client.api
    .post("/api/terminal/rerun", { json: { ...proof, reference }, ...(signal && { signal }) })
    .json();
  return terminalRerunReceiptSchema.parse(reply).address;
}
