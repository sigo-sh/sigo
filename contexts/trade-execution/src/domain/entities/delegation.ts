import type { ToolNetwork } from "@sigla/agent-tooling";

import type { AgentAuthorizationKind } from "../value-objects/agentAuthorization";
import type { Venue } from "../value-objects/venue";

// 委托授权（ADR-0217 §3，spec `docs/bot/tool-architecture.md` §2）：venue 无关实体 + 统一生命周期。
//
//   requested ──submit──▶ submitted ──confirm──▶ active ──revoke──▶ revoking ──revoked──▶ revoked
//       ▲                     │  └──── revoke ─────────────────────▲
//       └────── reject ───────┤
//       │                     │
//       └──── expire ─────────┴──── expire ────────┴──── expire ──▶ expired
//
// `reject`：HL 明确没收下（`User has pending agent removal` 吃掉了 nonce），请求回到 requested 等手机重签。
//
// `expired` 一律带 `endReason` 区分：请求过期未签 / 提交被 venue 拒（key 作废）/ 有效期到了 / 被续签换下（SIGLA-1829）。
// `revoking` = 撤销已生效（委托 key 已销毁，ADR-0188 §2.3「销毁即生效点」），链上顶替到丢弃地址的那一签还在收口。
// 终态与 `revoking` 的委托 key 都已销毁。状态只由本文件的 `nextDelegation` 推进；仓储只存取，应用层编排 venue 交互。

export const DELEGATION_STATUSES = [
  "requested",
  "submitted",
  "active",
  "revoking",
  "revoked",
  "expired",
] as const;
export type DelegationStatus = (typeof DELEGATION_STATUSES)[number];

export const DELEGATION_END_REASONS = [
  "request_expired",
  "submit_rejected",
  "validity_ended",
  "rotated",
  "revoked",
] as const;
export type DelegationEndReason = (typeof DELEGATION_END_REASONS)[number];

/** 最近一次 HL 提交被明确拒绝、值得记在委托上给两壳看的原因（名额满或其它未识别）。 */
export const DELEGATION_SUBMIT_FAILURES = ["agent_limit_reached", "rejected"] as const;
export type DelegationSubmitFailureReason = (typeof DELEGATION_SUBMIT_FAILURES)[number];

/** 原因码 + 发生时刻（epoch ms）。HL 原文不在这里——原文可能带地址，只进运营日志。 */
export interface DelegationSubmitFailure {
  readonly reason: DelegationSubmitFailureReason;
  readonly at: number;
}

/**
 * 协议给的 scope（ADR-0217 §5「范围 = 协议给的」）：HL agent 可签全部 L1 action、签不了 user-signed action
 *（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/nonces-and-api-wallets）。更细的限制归策略闸。
 */
export const DELEGATION_SCOPES: Readonly<Record<Venue, string>> = { hl: "l1_actions" };

export interface Delegation {
  readonly id: string;
  readonly venue: Venue;
  readonly network: ToolNetwork;
  /** 被代理账户：HL = master 地址（只代理 master，ADR-0217 §7），小写。 */
  readonly principal: string;
  /** 委托 key 的地址，小写；永不复用（ADR-0188 §2.3）。 */
  readonly delegateAddress: string;
  readonly scope: string;
  /** 链上授权的到期时刻（epoch ms）。 */
  readonly validUntil: number;
  readonly status: DelegationStatus;
  readonly endReason: DelegationEndReason | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly activatedAt: string | null;
  /**
   * 最近一次向 HL 提交被明确拒绝（名额满或其它未识别）。再次签发、或这次提交被 HL 收下之后清空。
   * `account_not_funded` 等可当场处理的拒绝不记在这里。
   */
  readonly lastSubmitFailure: DelegationSubmitFailure | null;
}

export type DelegationEvent =
  | { readonly type: "submit" }
  | { readonly type: "reject" }
  | { readonly type: "confirm" }
  | { readonly type: "revoke" }
  | { readonly type: "revoked" }
  | { readonly type: "expire"; readonly reason: Exclude<DelegationEndReason, "revoked"> };

const DAY = 86_400_000;

/** 到期前多久提醒续签：推送一次 + 授权卡高亮（ADR-0188 §2.3 / §2.4 步骤 7）。 */
export const DELEGATION_RENEWAL_NOTICE_MS = 7 * DAY;

/** 该委托的续签提醒时刻（推送到点 / 授权卡开始高亮）。 */
export function delegationRenewalNoticeAt(delegation: Delegation): number {
  return delegation.validUntil - DELEGATION_RENEWAL_NOTICE_MS;
}

/** 在用且已进续签提醒窗口（≤ 7 天到期）。 */
export function delegationExpiringSoon(delegation: Delegation, nowMs: number): boolean {
  return delegationUsable(delegation, nowMs) && nowMs >= delegationRenewalNoticeAt(delegation);
}

/** 推送深链的授权卡目标（`sigla://bot?…&to=delegation`）：server 推送 data、mobile 解析与深链规划共用。 */
export const DELEGATION_DEEP_LINK_TARGET = "delegation";

/** 推送点开进某个连接的详情（`connection_needs_reauth`，SIGLA-2393）：深链 `to=connection&c=<connectionId>`。 */
export const CONNECTION_DEEP_LINK_TARGET = "connection";

/**
 * 一份请求没能交到 HL 就收口（手机放弃 / 请求过期 / 退避用尽）的迁移：撤销的 key 早已销毁 ⇒ revoked；激活 / 续签 ⇒
 * 销毁这把新 key（`reason` 区分没签 / 被拒）。
 */
export function unsubmittedSettlement(
  kind: AgentAuthorizationKind,
  reason: "request_expired" | "submit_rejected",
): DelegationEvent {
  return kind === "revoke" ? { type: "revoked" } : { type: "expire", reason };
}

const TERMINAL: ReadonlySet<DelegationStatus> = new Set<DelegationStatus>(["revoked", "expired"]);

/** 终态：委托 key 已销毁（仓储里没有密文）、不能再签任何东西。仓储的 SQL 过滤与之同一集合。 */
export function isDelegationTerminal(status: DelegationStatus): boolean {
  return TERMINAL.has(status);
}

/** 委托 key 已销毁（终态，或撤销已生效、链上还在收口）：不能再签任何东西，仓储里没有密文。 */
export function delegationKeyDestroyed(status: DelegationStatus): boolean {
  return isDelegationTerminal(status) || status === "revoking";
}

/** 能签名的委托：active 且没过期。写管线执行阶段只认它。 */
export function delegationUsable(delegation: Delegation, nowMs: number): boolean {
  return delegation.status === "active" && delegation.validUntil > nowMs;
}

/**
 * 状态机的唯一推进点。非法迁移回 null（调用方当冲突处理，不落库）。
 * `expire` 的合法来源随原因：请求过期 / 被拒只发生在 requested / submitted，到期与被续签换下只在 active。
 */
export function nextDelegation(
  delegation: Delegation,
  event: DelegationEvent,
): Pick<Delegation, "status" | "endReason"> | null {
  const from = delegation.status;
  switch (event.type) {
    case "submit":
      return from === "requested" ? { status: "submitted", endReason: null } : null;
    case "reject":
      return from === "submitted" ? { status: "requested", endReason: null } : null;
    case "confirm":
      return from === "submitted" ? { status: "active", endReason: null } : null;
    case "revoke":
      // submitted：HL 可能已收下（结果未知），一样要顶替收口
      return from === "active" || from === "submitted"
        ? { status: "revoking", endReason: null }
        : null;
    case "revoked":
      return from === "revoking" ? { status: "revoked", endReason: "revoked" } : null;
    case "expire": {
      const allowed: Readonly<Record<typeof event.reason, readonly DelegationStatus[]>> = {
        request_expired: ["requested", "submitted"],
        submit_rejected: ["requested", "submitted"],
        validity_ended: ["active"],
        rotated: ["active"],
      };
      return allowed[event.reason].includes(from)
        ? { status: "expired", endReason: event.reason }
        : null;
    }
  }
}

/**
 * 写管线执行阶段要用的那一把（ADR-0188 §2.4 步骤 6「rotate 时先暂停写单」）：该 venue 有提交在途（激活 / 续签已交 HL、
 * 链上未核实）⇒ null——HL 按名字顶替，新 key 一旦落账旧 key 即失效，核实前不知道哪一把能签。否则 = 能签名的那份。
 */
export function signingDelegation(
  delegations: readonly Delegation[],
  venue: Venue,
  nowMs: number,
): Delegation | null {
  const own = delegations.filter((delegation) => delegation.venue === venue);
  if (own.some((delegation) => delegation.status === "submitted")) return null;
  return own.find((delegation) => delegationUsable(delegation, nowMs)) ?? null;
}

/**
 * 授权卡要显示的那一份：`active` 能签名 · `confirming` 已交回 DO 提交、链上待确认（激活或续签）· `none` 没有在用的委托
 *（含签发了还没签的 requested：可原样续签；`revoking` 已停用，也算 none）。
 */
export type DelegationPhase = "active" | "confirming" | "none";

export interface CurrentDelegation {
  readonly phase: DelegationPhase;
  /** active = 在用那份；confirming = 在途那份；none = 可续签的 requested 或 null。 */
  readonly delegation: Delegation | null;
  /** active 且离到期 ≤ 7 天：卡片高亮、提示续期。 */
  readonly expiringSoon: boolean;
  /** 已停用（key 已销毁）、链上顶替还没收口：手机可再签一次撤销请求。 */
  readonly turningOff: boolean;
}

/**
 * 某 venue 当前的委托授权（两壳授权卡的读模型）。续签期间旧 key 仍在用：新请求未签 ⇒ 仍是 active；已提交 ⇒ confirming
 *（写单暂停，见 `signingDelegation`）。`active` 但已过 `validUntil` 视同没有（到期静默停写，ADR-0188 §2.3）。
 */
export function currentDelegation(
  delegations: readonly Delegation[],
  venue: Venue,
  nowMs: number,
): CurrentDelegation {
  const live = delegations
    .filter((delegation) => delegation.venue === venue && !isDelegationTerminal(delegation.status))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const turningOff = live.some((delegation) => delegation.status === "revoking");
  const submitted = live.find((delegation) => delegation.status === "submitted");
  if (submitted !== undefined)
    return { phase: "confirming", delegation: submitted, expiringSoon: false, turningOff };
  const active = live.find((delegation) => delegationUsable(delegation, nowMs));
  if (active !== undefined)
    return {
      phase: "active",
      delegation: active,
      expiringSoon: delegationExpiringSoon(active, nowMs),
      turningOff,
    };
  const requested = live.find((delegation) => delegation.status === "requested");
  return { phase: "none", delegation: requested ?? null, expiringSoon: false, turningOff };
}
