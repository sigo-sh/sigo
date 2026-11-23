/**
 * 电脑侧（Web / 桌面）配对与待签请求的线格式解码（ADR-0207；server 见 `apps/server/src/routes/users/`）。
 * 不信响应：缺字段 / 类型错 → `malformed`。
 */
import type {
  InitiatedSignRequest,
  PairingWebFrame,
  PairingWebStatus,
  RedeemedPairing,
} from "../../domain/pairing/computerPairing.types";
import type { SignedExchangeBody } from "../../domain/sign-requests/signedExchangeBody";
import {
  SIGN_REQUEST_KINDS,
  type SignatureRsv,
  type SignRequestKind,
  type SignRequestStatus,
} from "../../domain/sign-requests/signRequest";
import { UserApiError } from "../../domain/userApiError";

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const HEX_32 = /^0x[0-9a-fA-F]{64}$/;
const AGENT_NAME = /^sigla-[a-z2-7]{6}$/;
const PAIRING_STATUSES: readonly PairingWebStatus[] = [
  "created",
  "scanned",
  "signed",
  "redeemed",
  "expired",
  "voided",
];
const SIGN_REQUEST_STATUSES: readonly SignRequestStatus[] = [
  "pending",
  "signed",
  "rejected",
  "expired",
  "voided",
];

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new UserApiError("malformed");
  return value as Record<string, unknown>;
}
function matching(value: unknown, pattern: RegExp, max = 128): string {
  if (typeof value !== "string" || value.length > max || !pattern.test(value))
    throw new UserApiError("malformed");
  return value;
}
function text(value: unknown, max = 512): string {
  if (typeof value !== "string" || value.length === 0 || value.length > max)
    throw new UserApiError("malformed");
  return value;
}
/** ISO 字符串或毫秒数 → 毫秒。 */
function instant(value: unknown): number {
  const ms = typeof value === "number" ? value : Date.parse(text(value, 64));
  if (!Number.isFinite(ms)) throw new UserApiError("malformed");
  return ms;
}
function oneOf<T extends string>(value: unknown, options: readonly T[]): T {
  if (typeof value !== "string" || !(options as readonly string[]).includes(value))
    throw new UserApiError("malformed");
  return value as T;
}

/** 登记响应：server 定的到期时间（以它为准校正本机倒计时）。 */
export function decodeRegisteredPairing(value: unknown): { readonly expiresAt: number } {
  return { expiresAt: instant(object(value)["expiresAt"]) };
}

export function decodePairingWebFrame(value: unknown): PairingWebFrame {
  const body = object(value);
  const status = oneOf(body["status"], PAIRING_STATUSES);
  const reason = body["reason"];
  return {
    status,
    expiresAt: instant(body["expiresAt"]),
    ...(reason === undefined
      ? {}
      : { reason: oneOf<"cancelled" | "declined">(reason, ["cancelled", "declined"]) }),
  };
}

function signature(value: unknown): SignatureRsv {
  const body = object(value);
  const v = body["v"];
  if (v !== 27 && v !== 28) throw new UserApiError("malformed");
  return { r: matching(body["r"], HEX_32), s: matching(body["s"], HEX_32), v };
}

function signedExchangeBody(value: unknown): SignedExchangeBody {
  const body = object(value);
  const nonce = body["nonce"];
  if (typeof nonce !== "number" || !Number.isSafeInteger(nonce))
    throw new UserApiError("malformed");
  const action = object(body["action"]);
  if (typeof action["type"] !== "string") throw new UserApiError("malformed");
  return { action, nonce, signature: signature(body["signature"]) };
}

export function decodeRedeemedPairing(value: unknown): RedeemedPairing {
  const body = object(value);
  const actions = body["actions"];
  if (!Array.isArray(actions) || actions.length > 3) throw new UserApiError("malformed");
  return {
    accessToken: matching(body["accessToken"], TOKEN),
    accessTokenExpiresAt: instant(body["accessTokenExpiresAt"]),
    refreshToken: matching(body["refreshToken"], TOKEN),
    sessionExpiresAt: instant(body["sessionExpiresAt"]),
    sessionId: text(body["sessionId"], 64),
    userId: text(body["userId"], 64),
    client: oneOf<"web" | "desktop">(body["client"], ["web", "desktop"]),
    agentName: matching(body["agentName"], AGENT_NAME),
    walletAddress: matching(body["walletAddress"], ADDRESS).toLowerCase(),
    actions: (actions as unknown[]).map(signedExchangeBody),
  };
}

export function decodeInitiatedSignRequest(value: unknown): InitiatedSignRequest {
  const body = object(value);
  const signatures = body["signatures"];
  if (signatures !== undefined && !Array.isArray(signatures)) throw new UserApiError("malformed");
  return {
    requestId: text(body["requestId"], 64),
    kind: oneOf<SignRequestKind>(body["kind"], SIGN_REQUEST_KINDS),
    status: oneOf(body["status"], SIGN_REQUEST_STATUSES),
    expiresAt: instant(body["expiresAt"]),
    ...(Array.isArray(signatures) ? { signatures: (signatures as unknown[]).map(signature) } : {}),
  };
}

export function decodeRenewedSession(value: unknown): {
  readonly expiresAt: number;
  readonly agentAddress: string;
} {
  const body = object(value);
  return {
    expiresAt: instant(body["expiresAt"]),
    agentAddress: matching(body["agentAddress"], ADDRESS).toLowerCase(),
  };
}
