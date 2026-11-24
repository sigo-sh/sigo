import {
  challengeResponseSchema,
  proofMessage,
  type DeviceProof,
  type ProofPurpose,
} from "@herdbeat/access/contract";
import {
  inboxOpenResponseSchema,
  type InboxTarget,
  type PushRegistration,
} from "@herdbeat/notifications/contract";
import {
  terminalInboxSchema,
  controlReceiptSchema,
  readTerminalEvents,
  type ControlReceipt,
  type ControlVersion,
  type TerminalCommand,
  type TerminalGrid,
} from "@herdbeat/terminals/contract";
import { p256 } from "@noble/curves/nist.js";
import {
  getRandomBytesAsync,
  digestStringAsync,
  CryptoDigestAlgorithm,
} from "expo-crypto";
import { fetch } from "expo/fetch";
import {
  getItemAsync,
  setItemAsync,
  WHEN_UNLOCKED_THIS_DEVICE_ONLY,
} from "expo-secure-store";
import type { TerminalLink } from "./terminal-link";

export class EnvironmentError extends Error {
  constructor(readonly status: number) {
    super(`Environment returned HTTP ${status}`);
  }
}

async function post(
  origin: string,
  path: string,
  body: object,
  signal: AbortSignal,
) {
  const response = await fetch(origin + path, {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    credentials: "include",
    redirect: "error",
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new EnvironmentError(response.status);
  }
  return response;
}

function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

async function prove(
  origin: string,
  privateKey: Uint8Array,
  purpose: ProofPurpose,
  signal: AbortSignal,
): Promise<DeviceProof> {
  const response = await post(origin, "/api/challenge", { purpose }, signal);
  const { challenge } = challengeResponseSchema.parse(await response.json());
  const publicKey = p256.getPublicKey(privateKey, false);
  const message = new TextEncoder().encode(proofMessage(purpose, challenge));
  return {
    challenge,
    key: {
      kty: "EC",
      crv: "P-256",
      x: base64url(publicKey.subarray(1, 33)),
      y: base64url(publicKey.subarray(33)),
    },
    signature: base64url(p256.sign(message, privateKey)),
  };
}

async function deviceStorageKey(origin: string) {
  const digest = await digestStringAsync(CryptoDigestAlgorithm.SHA256, origin);
  return `herdbeat.device.${digest}`;
}

async function loadDevice(origin: string) {
  const stored = await getItemAsync(await deviceStorageKey(origin));
  return stored
    ? Uint8Array.from(atob(stored), (byte) => byte.charCodeAt(0))
    : undefined;
}

export async function pairDevice(
  origin: string,
  invitation: string,
  signal: AbortSignal,
) {
  let key = await loadDevice(origin);
  if (!key) {
    // 先保存密钥，配对回执丢失时仍可使用同一台已登记的设备。
    key = p256.utils.randomSecretKey(await getRandomBytesAsync(48));
    await setItemAsync(
      await deviceStorageKey(origin),
      btoa(String.fromCharCode(...key)),
      {
        keychainAccessible: WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      },
    );
  }
  const proof = await prove(origin, key, "pair", signal);
  const response = await post(
    origin,
    "/api/pair",
    { ...proof, invitation },
    signal,
  );
  await response.json();
}

async function postWithDevice(
  origin: string,
  path: string,
  purpose: "inbox" | "push-register" | "observe",
  body: object,
  signal: AbortSignal,
) {
  const key = await loadDevice(origin);
  if (!key) throw new EnvironmentError(401);
  const connection = await prove(origin, key, "connect", signal);
  const connected = await post(origin, "/api/connect", connection, signal);
  await connected.json();
  const proof = await prove(origin, key, purpose, signal);
  return post(origin, path, { ...body, ...proof }, signal);
}

export async function listInbox(origin: string, signal: AbortSignal) {
  const response = await postWithDevice(
    origin,
    "/api/inbox",
    "inbox",
    {},
    signal,
  );
  return terminalInboxSchema.parse(await response.json()).entries;
}

export async function openInboxItem(
  origin: string,
  target: InboxTarget,
  signal: AbortSignal,
) {
  const response = await postWithDevice(
    origin,
    "/api/inbox/open",
    "inbox",
    target,
    signal,
  );
  return inboxOpenResponseSchema.parse(await response.json());
}

export async function registerPush(
  origin: string,
  registration: PushRegistration,
  signal: AbortSignal,
) {
  const response = await postWithDevice(
    origin,
    "/api/push/register",
    "push-register",
    registration,
    signal,
  );
  await response.json();
}

export async function* observeTerminal(
  link: TerminalLink,
  signal: AbortSignal,
) {
  const response = await postWithDevice(
    link.origin,
    "/api/observe",
    "observe",
    { reference: link.reference },
    signal,
  );
  if (!response.body) throw new Error("Missing terminal stream.");
  const reader = response.body.getReader();

  async function* chunks() {
    const decoder = new TextDecoder();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        yield decoder.decode(value, { stream: true });
      }
      yield decoder.decode();
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  }
  yield* readTerminalEvents(chunks());
}

export async function takeTerminalControl(
  origin: string,
  { streamId, generation }: ControlVersion,
  grid: TerminalGrid,
  signal: AbortSignal,
) {
  const response = await post(
    origin,
    "/api/terminal/control",
    { streamId, generation, grid },
    signal,
  );
  return controlReceiptSchema.parse(await response.json());
}

export async function sendTerminalCommand(
  origin: string,
  { streamId, generation, receipt }: ControlVersion & ControlReceipt,
  command: TerminalCommand,
  signal: AbortSignal,
) {
  const response = await post(
    origin,
    "/api/terminal/input",
    { streamId, generation, receipt, command },
    signal,
  );
  await response.body?.cancel().catch(() => undefined);
}
