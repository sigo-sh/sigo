// `apps/execution` 的委托授权端点（SIGLA-1827 服务端，SIGLA-1828 / 1829 手机端；SIG-88 起在执行环境，SIG-89 客户端改连）：查看（三端）· 签发激活 / 续签请求、交回签名、
// 撤销、放弃（仅手机会话）。
// 响应里只有实体字段（地址、期限、状态）与签发出去的 attested 请求，不含任何 key 材料。失败体恒 `{ error }`（大写码），
// 归一成可操作的失败：没入金去入金、地址被占用重新签发、venue 不可达轮询 `GET /delegations`。
import ky, { HTTPError } from "ky";

import { isNullableString, isOneOf, isRecord } from "@sigla/shared-kernel/server";

import { API_BASE } from "../../contract/base";
import {
  DELEGATION_END_REASONS,
  DELEGATION_STATUSES,
  DELEGATION_SUBMIT_FAILURES,
  type Delegation,
  type DelegationSubmitFailure,
} from "../../domain/entities/delegation";
import {
  AGENT_AUTHORIZATION_KINDS,
  type AttestedAgentAuthorization,
  type BotAgentAuthorization,
} from "../../domain/value-objects/agentAuthorization";
import { VENUES } from "../../domain/value-objects/venue";

const TOOL_NETWORKS = ["mainnet", "testnet"] as const;

/**
 * 手机交回的 HL `approveAgent` 请求体（= `@sigla/account` 的 `signAgentApproval` 产出、提交端点 `SignedAgentApprovalSchema`
 * 的入参）。这里只写线上形状，服务端逐字段校验。
 */
export interface SignedAgentApproval {
  readonly action: {
    readonly type: "approveAgent";
    readonly signatureChainId: string;
    readonly hyperliquidChain: "Mainnet" | "Testnet";
    readonly agentAddress: string;
    readonly agentName: string;
    readonly nonce: number;
  };
  readonly nonce: number;
  readonly signature: { readonly r: string; readonly s: string; readonly v: 27 | 28 };
}

export type DelegationApiFailure =
  | "session_invalid"
  /** 全局暂停：调用方重拉 `/me` 让 Bot tab 换态。 */
  | "access_denied"
  /** 签发 / 提交只在手机会话（Web / 桌面走手机待签请求，SIGLA-1830）。 */
  | "phone_required"
  | "request_in_flight"
  | "request_not_found"
  | "already_submitted"
  | "request_expired"
  | "payload_mismatch"
  | "nonce_out_of_window"
  | "signer_mismatch"
  /** HL：地址被批过（不能重批存活地址）⇒ 服务端已作废这把 key 并重签发（`DelegationError.reissued`）。 */
  | "agent_already_used"
  /** HL：上一次顶替的旧地址还在注销（约十秒），稍后重签同一份请求。 */
  | "pending_agent_removal"
  /** HL：账户没入金不能批 agent。 */
  | "account_not_funded"
  /** HL：named agent 名额满。重试不会成功，去 Devices 登出一台电脑腾位。 */
  | "agent_limit_reached"
  | "rejected"
  /** venue 不可达：结果未知，轮询 `GET /delegations`。 */
  | "venue_unavailable"
  | "unknown";

const SERVER_CODES: ReadonlySet<DelegationApiFailure> = new Set<DelegationApiFailure>([
  "phone_required",
  "request_in_flight",
  "request_not_found",
  "already_submitted",
  "request_expired",
  "payload_mismatch",
  "nonce_out_of_window",
  "signer_mismatch",
  "agent_already_used",
  "pending_agent_removal",
  "account_not_funded",
  "agent_limit_reached",
  "rejected",
  "venue_unavailable",
]);

export class DelegationError extends Error {
  readonly failure: DelegationApiFailure;
  /** `agent_already_used`：服务端已重签发的新请求（新地址），照它重签。 */
  readonly reissued: AttestedAgentAuthorization | null;

  constructor(failure: DelegationApiFailure, reissued: AttestedAgentAuthorization | null = null) {
    super(`Bot delegation request failed: ${failure}`);
    this.name = "DelegationError";
    this.failure = failure;
    this.reissued = reissued;
  }
}

/** 两壳的委托授权视图（= `GET /delegations`）。 */
export interface DelegationsView {
  readonly delegations: readonly Delegation[];
  /** 手机可断点续签的那一份（同一份请求原样再给）。 */
  readonly pendingRequest: AttestedAgentAuthorization | null;
}

const isInteger = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value);

function decodeDelegation(value: unknown): Delegation | null {
  if (!isRecord(value)) return null;
  const { id, venue, network, principal, delegateAddress, scope, validUntil, status } = value;
  const { endReason, createdAt, updatedAt, activatedAt } = value;
  if (
    typeof id !== "string" ||
    !isOneOf(VENUES, venue) ||
    !isOneOf(TOOL_NETWORKS, network) ||
    typeof principal !== "string" ||
    typeof delegateAddress !== "string" ||
    typeof scope !== "string" ||
    !isInteger(validUntil) ||
    !isOneOf(DELEGATION_STATUSES, status) ||
    !(endReason === null || isOneOf(DELEGATION_END_REASONS, endReason)) ||
    typeof createdAt !== "string" ||
    typeof updatedAt !== "string" ||
    !isNullableString(activatedAt)
  )
    return null;
  const lastSubmitFailure = decodeSubmitFailure(value["lastSubmitFailure"]);
  if (lastSubmitFailure === undefined) return null;
  return {
    id,
    venue,
    network,
    principal,
    delegateAddress,
    scope,
    validUntil,
    status,
    endReason,
    createdAt,
    updatedAt,
    activatedAt,
    lastSubmitFailure,
  };
}

/** 缺字段或 null = 没有失败（旧 bot 不带这字段，不能因此拒整份视图）。形状坏了回 undefined，整份委托作废。 */
function decodeSubmitFailure(value: unknown): DelegationSubmitFailure | null | undefined {
  if (value === undefined || value === null) return null;
  if (!isRecord(value)) return undefined;
  const { reason, at } = value;
  if (!isOneOf(DELEGATION_SUBMIT_FAILURES, reason) || !isInteger(at)) return undefined;
  return { reason, at };
}

/**
 * attested 请求：只取契约里的 10 个字段（金库按原文重算 digest，多一个键就拒），签名形状先在这里核一遍。
 * 手机待签请求里转来的原文（SIGLA-1830）也经它解。
 */
export function decodeAttestedAgentAuthorization(
  value: unknown,
): AttestedAgentAuthorization | null {
  if (!isRecord(value) || !isRecord(value["request"])) return null;
  const { attestation, attester } = value;
  const raw = value["request"];
  const { venue, network, master, agentAddress, kind, agentName, requestId } = raw;
  const { validUntil, issuedAt, expiresAt } = raw;
  if (
    typeof attestation !== "string" ||
    !/^0x[0-9a-fA-F]{130}$/.test(attestation) ||
    typeof attester !== "string" ||
    !isOneOf(VENUES, venue) ||
    !isOneOf(TOOL_NETWORKS, network) ||
    typeof master !== "string" ||
    typeof agentAddress !== "string" ||
    !isOneOf(AGENT_AUTHORIZATION_KINDS, kind) ||
    typeof agentName !== "string" ||
    !isInteger(validUntil) ||
    !isInteger(issuedAt) ||
    !isInteger(expiresAt) ||
    typeof requestId !== "string"
  )
    return null;
  const request: BotAgentAuthorization = {
    venue,
    network,
    master,
    agentAddress,
    kind,
    agentName,
    validUntil,
    issuedAt,
    expiresAt,
    requestId,
  };
  return { request, attestation: attestation as `0x${string}`, attester };
}

function decodeDelegations(body: unknown): DelegationsView {
  if (!isRecord(body) || !Array.isArray(body["delegations"])) throw new DelegationError("unknown");
  const delegations = body["delegations"].map(decodeDelegation);
  if (delegations.some((delegation) => delegation === null)) throw new DelegationError("unknown");
  const pending = body["pendingRequest"];
  const pendingRequest = pending === null ? null : decodeAttestedAgentAuthorization(pending);
  if (pending !== null && pendingRequest === null) throw new DelegationError("unknown");
  return { delegations: delegations as Delegation[], pendingRequest };
}

function decodeDelegationEnvelope(body: unknown): Delegation {
  const delegation = isRecord(body) ? decodeDelegation(body["delegation"]) : null;
  if (delegation === null) throw new DelegationError("unknown");
  return delegation;
}

async function failureOf(error: unknown): Promise<DelegationError> {
  if (!(error instanceof HTTPError)) return new DelegationError("unknown");
  const { status } = error.response;
  if (status === 401) return new DelegationError("session_invalid");
  const body: unknown = await error.response.json().catch(() => null);
  const code =
    isRecord(body) && typeof body["error"] === "string" ? body["error"].toLowerCase() : null;
  if (code !== null && SERVER_CODES.has(code as DelegationApiFailure)) {
    const reissued =
      isRecord(body) && "request" in body
        ? decodeAttestedAgentAuthorization(body["request"])
        : null;
    return new DelegationError(code as DelegationApiFailure, reissued);
  }
  // 503 只带 VENUE_UNAVAILABLE 时才是「结果未知」；别的 503 是全局暂停（同其它端点）
  if (status === 503) return new DelegationError("access_denied");
  return new DelegationError("unknown");
}

const TIMEOUT_MS = 15_000;
/** 提交要等 DO 走完 `/exchange` + 核 `extraAgents`（最多 3 次 × 1 s），给足余量。 */
const SUBMIT_TIMEOUT_MS = 30_000;

async function call(
  origin: string,
  accessToken: string,
  path: string,
  init: { readonly method: "get" | "post"; readonly json?: unknown; readonly timeout?: number },
): Promise<unknown> {
  try {
    const response = await ky(`${origin}${API_BASE}${path}`, {
      method: init.method,
      headers: { authorization: `Bearer ${accessToken}` },
      ...(init.json === undefined ? {} : { json: init.json }),
      timeout: init.timeout ?? TIMEOUT_MS,
      retry: 0,
    });
    return await response.json();
  } catch (error) {
    throw await failureOf(error);
  }
}

export async function fetchDelegations(
  origin: string,
  accessToken: string,
): Promise<DelegationsView> {
  return decodeDelegations(await call(origin, accessToken, "/delegations", { method: "get" }));
}

/** 签发 HL 激活 / 续签请求（已有在用委托 ⇒ rotate）；已有 requested 的请求时服务端原样返回它（断点续签）。 */
export async function issueDelegation(
  origin: string,
  accessToken: string,
): Promise<AttestedAgentAuthorization> {
  const body = await call(origin, accessToken, "/delegations/hl/requests", { method: "post" });
  const attested = isRecord(body) ? decodeAttestedAgentAuthorization(body["request"]) : null;
  if (attested === null) throw new DelegationError("unknown");
  return attested;
}

/** 交回手机签好的 `approveAgent`；DO 核签后提交 HL，回 active（或 submitted：已收下、链上待确认）。 */
export async function submitDelegation(
  origin: string,
  accessToken: string,
  requestId: string,
  signed: SignedAgentApproval,
): Promise<Delegation> {
  const body = await call(
    origin,
    accessToken,
    `/delegations/requests/${encodeURIComponent(requestId)}/submit`,
    { method: "post", json: signed, timeout: SUBMIT_TIMEOUT_MS },
  );
  return decodeDelegationEnvelope(body);
}

/** 停用 bot 交易：服务端当场销毁委托 key；回要手机签的链上顶替请求（没有 = null）。 */
export async function revokeDelegationRequest(
  origin: string,
  accessToken: string,
): Promise<AttestedAgentAuthorization | null> {
  const body = await call(origin, accessToken, "/delegations/hl/revoke", { method: "post" });
  if (!isRecord(body) || !("request" in body)) throw new DelegationError("unknown");
  if (body["request"] === null) return null;
  const attested = decodeAttestedAgentAuthorization(body["request"]);
  if (attested === null) throw new DelegationError("unknown");
  return attested;
}

/** 放弃一份未提交的请求（原生面取消 / 签名失败）。 */
export async function abandonDelegation(
  origin: string,
  accessToken: string,
  requestId: string,
): Promise<Delegation> {
  const body = await call(
    origin,
    accessToken,
    `/delegations/requests/${encodeURIComponent(requestId)}/abandon`,
    { method: "post" },
  );
  return decodeDelegationEnvelope(body);
}
