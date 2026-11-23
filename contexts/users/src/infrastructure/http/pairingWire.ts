/**
 * 扫码配对 / 设备会话 / 手机待签请求的线格式解码（ADR-0207；server 见 `apps/server/src/routes/users/`）。
 * 不信响应：缺字段 / 类型错 → `malformed`，不写入任何状态。
 */
import type { DeviceSessionWire } from "../../contract";
import type { DeviceSession } from "../../domain/device-sessions/deviceSession";
import {
  isAgentRemovalStatus,
  type RelayedRemoval,
} from "../../domain/device-sessions/revocationView";
import type { PairingReplace, PairingScan } from "../../domain/pairing/pairingScan.types";
import type { PhoneSignRequest } from "../../domain/sign-requests/phoneSignRequest.types";
import { SIGN_REQUEST_KINDS, type SignRequestKind } from "../../domain/sign-requests/signRequest";
import { UserApiError } from "../../domain/userApiError";

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new UserApiError("malformed");
  return value as Record<string, unknown>;
}
function text(value: unknown, max = 512): string {
  if (typeof value !== "string" || value.length === 0 || value.length > max)
    throw new UserApiError("malformed");
  return value;
}
function optionalText(value: unknown, max = 512): string | null {
  return value === null || value === undefined ? null : text(value, max);
}
/** 非签名上下文的文本：不合法不报错，降级为 null。 */
function contextText(value: unknown, max: number): string | null {
  return typeof value === "string" && value.length > 0 && value.length <= max ? value : null;
}
function iso(value: unknown): string {
  const raw = text(value, 64);
  if (!Number.isFinite(Date.parse(raw))) throw new UserApiError("malformed");
  return raw;
}
function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new UserApiError("malformed");
  return value;
}
function matching(value: unknown, pattern: RegExp): string {
  const raw = text(value, 128);
  if (!pattern.test(raw)) throw new UserApiError("malformed");
  return raw;
}

export function decodePairingScan(value: unknown): PairingScan {
  const body = object(value);
  const device = object(body["device"]);
  const agent = object(body["agent"]);
  const client = device["client"];
  if (client !== "web" && client !== "desktop") throw new UserApiError("malformed");
  if (typeof body["sameNetwork"] !== "boolean" || typeof body["noRoom"] !== "boolean")
    throw new UserApiError("malformed");
  return {
    scanTicket: matching(body["scanTicket"], TOKEN),
    device: {
      client,
      label: text(device["label"], 120),
      ua: optionalText(device["ua"]) ?? "",
      city: optionalText(device["city"], 120),
    },
    agent: {
      address: matching(agent["address"], ADDRESS).toLowerCase(),
      name: matching(agent["name"], /^sigla-[a-z2-7]{6}$/),
    },
    sameNetwork: body["sameNetwork"],
    replace: body["replace"] === null ? null : decodePairingReplace(body["replace"]),
    noRoom: body["noRoom"],
    expiresAt: iso(body["expiresAt"]),
  };
}

function decodePairingReplace(value: unknown): PairingReplace {
  const body = object(value);
  return {
    sessionId: text(body["sessionId"], 64),
    deviceLabel: optionalText(body["deviceLabel"], 120),
    agentName: matching(body["agentName"], /^sigla-[a-z2-7]{6}$/),
  };
}

export function decodeApprovedPairing(value: unknown): { readonly agentName: string } {
  return { agentName: matching(object(value)["agentName"], /^sigla-[a-z2-7]{6}$/) };
}

/** 设备会话线上形（`@sigla/users/contract` 已按 schema 校验）→ 领域：地址统一小写，`location` 即归属地。 */
export function deviceSessionFromWire(wire: DeviceSessionWire): DeviceSession {
  return {
    sessionId: wire.sessionId,
    client: wire.client,
    deviceLabel: wire.deviceLabel,
    ua: wire.ua,
    ipGeo: wire.location,
    agentAddress: wire.agentAddress?.toLowerCase() ?? null,
    agentName: wire.agentName,
    createdAt: wire.createdAt,
    lastSeenAt: wire.lastSeenAt,
    expiresAt: wire.expiresAt,
    endedAt: wire.endedAt,
    agentRevokedAt: wire.agentRevokedAt,
    current: wire.current,
  };
}

/** 撤销中继进度（`GET /me/agent-removals`）：只取分组要的两项，其余字段不读。 */
export function decodeAgentRemovals(value: unknown): RelayedRemoval[] {
  return list(object(value)["items"]).map((entry) => {
    const body = object(entry);
    const status = body["status"];
    if (!isAgentRemovalStatus(status)) throw new UserApiError("malformed");
    return { sessionId: text(body["sessionId"], 64), status };
  });
}

function signRequestKind(value: unknown): SignRequestKind {
  if (typeof value !== "string" || !(SIGN_REQUEST_KINDS as readonly string[]).includes(value))
    throw new UserApiError("malformed");
  return value as SignRequestKind;
}

export function decodePhoneSignRequest(value: unknown): PhoneSignRequest {
  const body = object(value);
  const initiator = object(body["initiator"]);
  const client = initiator["client"];
  if (client !== "web" && client !== "desktop") throw new UserApiError("malformed");
  const status = body["status"];
  if (
    status !== "pending" &&
    status !== "signed" &&
    status !== "rejected" &&
    status !== "expired" &&
    status !== "voided"
  )
    throw new UserApiError("malformed");
  return {
    requestId: matching(body["requestId"], UUID),
    kind: signRequestKind(body["kind"]),
    // payload 原样：由 `decodePhoneSignPayload` 按契约解，解不出就拒签（不在这里丢弃整条，收件箱仍能显示并拒绝）。
    payload: body["payload"],
    initiator: {
      client,
      deviceLabel: optionalText(initiator["deviceLabel"], 120),
      // 非签名上下文：旧 server 不带、类型 / 长度不对都按「未知」降级为 null——不能因为它让整个收件箱解码失败（SIGLA-2113）。
      city: contextText(initiator["city"], 120),
      sameNetwork: typeof initiator["sameNetwork"] === "boolean" ? initiator["sameNetwork"] : null,
    },
    createdAt: iso(body["createdAt"]),
    expiresAt: iso(body["expiresAt"]),
    status,
  };
}

/** 收件箱列表：本版本不认识的种类整条跳过（server 先于 App 上新种类时，旧 App 只是看不到它，别的请求照常签）。 */
export function decodePhoneSignRequests(value: unknown): PhoneSignRequest[] {
  return list(object(value)["items"])
    .filter((item) => {
      const kind: unknown =
        typeof item === "object" && item !== null ? Reflect.get(item, "kind") : null;
      return SIGN_REQUEST_KINDS.some((known) => known === kind);
    })
    .map(decodePhoneSignRequest);
}
