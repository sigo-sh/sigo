import {
  challengeResponseSchema,
  type ProofPurpose,
} from "@herdbeat/access/contract";
import {
  controlReceiptSchema,
  readTerminalEvents,
  type ControlReceipt,
  type ControlVersion,
  type TerminalCommand,
  type TerminalGrid,
  type TerminalReference,
} from "@herdbeat/terminals/contract";
import ky from "ky";
import { desktopWorkbench } from "./desktop-workbench.js";
import { loadDeviceKey, signChallenge } from "./device-key.js";
import {
  environmentKey,
  relayOrigin,
  remoteEnvironment,
} from "./relay-route.js";

function remoteFetch(
  relay: URL,
  environment: string,
  pin: string,
): typeof fetch {
  const transport = import("./relay-api.js").then(({ createRelayFetch }) =>
    createRelayFetch(relay, environment, pin),
  );
  return async (input, init) => (await transport)(input, init);
}

export const api = ky.create({
  retry: 0,
  ...(relayOrigin &&
    remoteEnvironment &&
    environmentKey && {
      fetch: remoteFetch(relayOrigin, remoteEnvironment, environmentKey),
    }),
});

export async function proveDevice(
  purpose: ProofPurpose,
  key: CryptoKeyPair,
  signal?: AbortSignal,
) {
  const reply = await api
    .post("/api/challenge", {
      json: { purpose },
      ...(signal && { signal }),
    })
    .json();
  const { challenge } = challengeResponseSchema.parse(reply);
  return signChallenge(key, purpose, challenge);
}

export async function workbenchProof(
  purpose: "layout-read" | "layout-edit" | "observe",
  signal?: AbortSignal,
) {
  if (desktopWorkbench) return {};
  const key = await loadDeviceKey();
  if (!key) throw new Error("Missing device key.");
  return proveDevice(purpose, key, signal);
}

export async function* terminalEvents(
  reference: TerminalReference,
  signal: AbortSignal,
) {
  const proof = await workbenchProof("observe", signal);
  const response = await api.post("/api/observe", {
    json: { ...proof, reference },
    signal,
  });
  if (!response.body) throw new Error("Missing terminal stream.");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  async function* chunks() {
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) return;
        yield value;
      }
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  }
  yield* readTerminalEvents(chunks());
}

export async function takeTerminalControl(
  version: ControlVersion,
  grid: TerminalGrid,
  signal: AbortSignal,
) {
  const reply = await api
    .post("/api/terminal/control", {
      json: {
        streamId: version.streamId,
        generation: version.generation,
        grid,
      },
      signal,
    })
    .json();
  return controlReceiptSchema.parse(reply);
}

export function sendTerminalCommand(
  version: ControlVersion & ControlReceipt,
  command: TerminalCommand,
  signal: AbortSignal,
) {
  return api.post("/api/terminal/input", {
    json: {
      streamId: version.streamId,
      generation: version.generation,
      receipt: version.receipt,
      command,
    },
    signal,
  });
}
