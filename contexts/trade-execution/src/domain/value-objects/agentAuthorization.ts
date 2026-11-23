import type { ToolNetwork } from "@sigla/agent-tooling";

import type { Venue } from "./venue";

// `BotAgentAuthorization` 请求（ADR-0188 §2.4 步骤 1 / 2，ADR-0217 §4）：所有者 DO 签发、attestation key 以 EIP-712 签名，
// 手机金库验签通过才渲染 bot 专属确认面、签 `approveAgent`。字段与类型是金库 Rust 策略（SIGLA-1828）的验签契约：
// 改一个字段 = 改金库 + 发原生包，故类型名与 domain 带版本号。

export const AGENT_AUTHORIZATION_KINDS = ["activate", "rotate", "revoke"] as const;
export type AgentAuthorizationKind = (typeof AGENT_AUTHORIZATION_KINDS)[number];

export interface BotAgentAuthorization {
  readonly venue: Venue;
  readonly network: ToolNetwork;
  /** 签名者必须是它（小写）。 */
  readonly master: string;
  /** 本次 `approveAgent` 的目标地址（小写）：激活 / 续签 = DO 新生成的委托 key，撤销 = 无人持有的丢弃地址。 */
  readonly agentAddress: string;
  readonly kind: AgentAuthorizationKind;
  /** 链上 named agent 名（含 ` valid_until <ms>` 后缀），手机原样签入。 */
  readonly agentName: string;
  readonly validUntil: number;
  readonly issuedAt: number;
  readonly expiresAt: number;
  readonly requestId: string;
}

/** 签发出去的请求：请求本体 + attestation 签名 + 签发地址（金库按网络登记表比对，不信这个字段，只供排障）。 */
export interface AttestedAgentAuthorization {
  readonly request: BotAgentAuthorization;
  readonly attestation: `0x${string}`;
  readonly attester: string;
}

const MINUTE = 60_000;
const DAY = 86_400_000;

/** 请求寿命上限：`expiresAt − issuedAt ≤ 10 min`。 */
export const AGENT_AUTHORIZATION_MAX_TTL_MS = 10 * MINUTE;
/** activate / rotate 的授权期限上限（min(HL 180 天, 90 天)，ADR-0217 §5）。 */
export const DELEGATION_MAX_VALIDITY_MS = 90 * DAY;
/** revoke 的丢弃授权期限上限（`valid_until now + 90 s` 一类的短效顶替，ADR-0188 §2.3）。 */
export const REVOKE_MAX_VALIDITY_MS = 10 * MINUTE;

/**
 * revoke 请求寿命：比丢弃授权的期限（`REVOKE_MAX_VALIDITY_MS`）短一半——手机在窗口末尾才签，交到 HL 时丢弃授权也还剩
 * ≥ 5 min；`valid_until` 已过 HL 回 `already expired`（ADR-0188 §2.3，S1 实测）。
 */
export const REVOKE_REQUEST_TTL_MS = 5 * MINUTE;

/** HL `extraAgents` 的一项；`name` 是去掉 ` valid_until` 后缀的基名，`validUntil` null = 不过期。 */
export interface ListedAgent {
  readonly address: string;
  readonly name: string;
  readonly validUntil: number | null;
}

/**
 * 就绪判定：该地址在 master 的 `extraAgents` 里且未过期。过期项 HL 可能还列着（S1 见在列、S4 见已剪），
 * 必须自己按 `validUntil > now` 过滤（ADR-0188 §2.3）。
 */
export function agentListedLive(
  agents: readonly ListedAgent[],
  address: string,
  nowMs: number,
): boolean {
  const target = address.toLowerCase();
  return agents.some(
    (agent) =>
      agent.address.toLowerCase() === target &&
      (agent.validUntil === null || agent.validUntil > nowMs),
  );
}

/** HL 上 bot 的 named agent 基名（ADR-0188 §2.3：与 `sigla-agent` / `sigla-mobile` 并存、按名字顶替）。 */
export const HL_BOT_AGENT_NAME = "sigla-bot";

/**
 * HL named agent 名：`sigla-bot valid_until <ms>`。HL 按去掉后缀的基名顶替同名 agent、按后缀定到期
 *（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/nonces-and-api-wallets；ADR-0188 S4 实测）。
 */
export function hlBotAgentName(validUntil: number): string {
  return `${HL_BOT_AGENT_NAME} valid_until ${validUntil}`;
}

export type AgentAuthorizationViolation =
  "ttl_out_of_range" | "validity_out_of_range" | "agent_name_mismatch";

/**
 * 请求约束（ADR-0188 §2.4 步骤 1）。签发前在 DO 内自检，金库侧另有同一套规则（双端各验一次）。
 * 返回第一条违反项；全部满足回 null。
 */
export function checkAgentAuthorization(
  request: BotAgentAuthorization,
): AgentAuthorizationViolation | null {
  const ttl = request.expiresAt - request.issuedAt;
  if (ttl <= 0 || ttl > AGENT_AUTHORIZATION_MAX_TTL_MS) return "ttl_out_of_range";
  const validity = request.validUntil - request.issuedAt;
  const maxValidity =
    request.kind === "revoke" ? REVOKE_MAX_VALIDITY_MS : DELEGATION_MAX_VALIDITY_MS;
  if (validity <= 0 || validity > maxValidity) return "validity_out_of_range";
  if (request.venue === "hl" && request.agentName !== hlBotAgentName(request.validUntil))
    return "agent_name_mismatch";
  return null;
}

/**
 * attestation 的 EIP-712 domain 与类型（金库 Rust 用同一份）。不带 chainId / verifyingContract：这不是链上消息，
 * 跨网防重放靠 `network` 字段、跨 venue 靠 `venue` 字段（attestation key 各 venue 共用，ADR-0217 §4）。
 */
export const AGENT_AUTHORIZATION_DOMAIN = { name: "Sigla Bot", version: "1" } as const;

export const AGENT_AUTHORIZATION_TYPES = {
  BotAgentAuthorization: [
    { name: "venue", type: "string" },
    { name: "network", type: "string" },
    { name: "master", type: "address" },
    { name: "agentAddress", type: "address" },
    { name: "kind", type: "string" },
    { name: "agentName", type: "string" },
    { name: "validUntil", type: "uint64" },
    { name: "issuedAt", type: "uint64" },
    { name: "expiresAt", type: "uint64" },
    { name: "requestId", type: "string" },
  ],
} as const;
