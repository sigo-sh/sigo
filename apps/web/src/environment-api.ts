import {
  challengeResponseSchema,
  type ProofPurpose,
} from "@herdbeat/access/contract";
import {
  controlReceiptSchema,
  terminalObserveEventSchema,
  type ControlReceipt,
  type ControlVersion,
  type TerminalCommand,
  type TerminalGrid,
  type TerminalReference,
} from "@herdbeat/terminals/contract";
import ky from "ky";
import { loadDeviceKey, signChallenge } from "./device-key.js";

export const api = ky.create({ retry: 0 });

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

const MAX_EVENT_LENGTH = 6 * 1024 * 1024;

export async function* terminalEvents(
  reference: TerminalReference,
  signal: AbortSignal,
) {
  const key = await loadDeviceKey();
  if (!key) throw new Error("Missing device key.");
  const proof = await proveDevice("observe", key, signal);
  const response = await api.post("/api/observe", {
    json: { ...proof, reference },
    signal,
  });
  if (!response.body) throw new Error("Missing terminal stream.");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  try {
    let pending = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      pending += value;
      let newline = pending.indexOf("\n");
      while (newline !== -1) {
        if (newline > MAX_EVENT_LENGTH)
          throw new Error("Terminal event exceeds limit.");
        yield terminalObserveEventSchema.parse(
          JSON.parse(pending.slice(0, newline)),
        );
        pending = pending.slice(newline + 1);
        newline = pending.indexOf("\n");
      }
      if (pending.length > MAX_EVENT_LENGTH)
        throw new Error("Terminal event exceeds limit.");
    }
    if (pending) throw new Error("Incomplete terminal event.");
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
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
