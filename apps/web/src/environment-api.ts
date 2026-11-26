import { challengeResponseSchema, type ProofPurpose } from "@sigo/access/contract";
import {
  controlReceiptSchema,
  readTerminalEvents,
  terminalRerunReceiptSchema,
  type ControlReceipt,
  type ControlVersion,
  type TerminalCommand,
  type TerminalGrid,
  type TerminalReference,
} from "@sigo/terminals/contract";
import ky from "ky";

import { desktopWorkbench } from "./desktop-workbench.ts";
import { loadDeviceKey, signChallenge } from "./device-key.ts";
import { remoteEnvironment, type RemoteEnvironment } from "./relay-route.ts";
import { remoteConnection } from "./remote-connection.ts";

export const connection = remoteEnvironment && remoteConnection(remoteEnvironment);

function remoteFetch(remote: RemoteEnvironment): typeof fetch {
  const transport = import("./relay-api.ts").then(({ createRelayFetch }) =>
    createRelayFetch(remote, connection ?? remoteConnection(remote)),
  );
  return async (input, init) => (await transport)(input, init);
}

export const api = ky.create({
  retry: 0,
  ...(remoteEnvironment && { fetch: remoteFetch(remoteEnvironment) }),
});

export async function proveDevice(
  purpose: ProofPurpose,
  key: CryptoKeyPair,
  signal?: AbortSignal,
  /** `grant` 用途必须带设备承诺（见 `commitGrant`）。 */
  commitment?: string,
) {
  const reply = await api
    .post("/api/challenge", {
      json: { purpose, ...(commitment && { commitment }) },
      ...(signal && { signal }),
    })
    .json();
  const { challenge } = challengeResponseSchema.parse(reply);
  return signChallenge(key, purpose, challenge);
}

export async function workbenchProof(
  purpose: "layout-read" | "layout-edit" | "observe" | "inbox",
  signal?: AbortSignal,
) {
  if (desktopWorkbench) return {};
  const key = await loadDeviceKey();
  if (!key) throw new Error("Missing device key.");
  return proveDevice(purpose, key, signal);
}

/** 重新运行已退出的程序：环境起新终端并让布局里的窗格改显示它，返回新终端地址。 */
export async function rerunTerminal(reference: TerminalReference, signal?: AbortSignal) {
  const proof = await workbenchProof("layout-edit", signal);
  const reply = await api
    .post("/api/terminal/rerun", { json: { ...proof, reference }, ...(signal && { signal }) })
    .json();
  return terminalRerunReceiptSchema.parse(reply).address;
}

export async function* terminalEvents(reference: TerminalReference, signal: AbortSignal) {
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
