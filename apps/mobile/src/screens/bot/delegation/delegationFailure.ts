// 委托授权失败 → 文案档（SIGLA-1829 / 1830）：Bot 设置页的授权卡与电脑转来的待签请求共用一份归档。
import {
  classifyWalletError,
  isSigningPolicyRejected,
  isVaultAuthenticationFailed,
} from "@sigla/account/shell";
import type { DelegationApiFailure } from "@sigla/trade-execution";
import { DelegationError } from "@sigla/trade-execution/shell";

export type DelegationFailure =
  | "policy"
  | "authentication"
  | "unfunded"
  | "expired"
  | "confirming"
  | "busy"
  | "agentLimit"
  | "unknown";

/** 服务端失败码 → 文案档（穷尽：`@sigla/trade-execution` 加码时 tsc 逼这里归档）。 */
const DELEGATION_FAILURES: Readonly<Record<DelegationApiFailure, DelegationFailure>> = {
  account_not_funded: "unfunded",
  agent_already_used: "expired",
  request_expired: "expired",
  request_not_found: "expired",
  venue_unavailable: "confirming",
  already_submitted: "confirming",
  request_in_flight: "confirming",
  pending_agent_removal: "busy",
  session_invalid: "unknown",
  access_denied: "unknown",
  phone_required: "unknown",
  payload_mismatch: "unknown",
  nonce_out_of_window: "unknown",
  signer_mismatch: "unknown",
  agent_limit_reached: "agentLimit",
  rejected: "unknown",
  unknown: "unknown",
};

/** 失败 → 文案档；用户在原生面取消 ⇒ null（安静退回）。 */
export function delegationFailureOf(error: unknown): DelegationFailure | null {
  if (error === null || error === undefined) return null;
  if (isSigningPolicyRejected(error)) return "policy";
  // Face ID / 指纹没过：签名前就停了、什么都没发出去，不是网络问题
  if (isVaultAuthenticationFailed(error)) return "authentication";
  if (error instanceof DelegationError) return DELEGATION_FAILURES[error.failure];
  const kind = classifyWalletError(error);
  if (kind === "userRejected") return null;
  return kind === "needsDeposit" ? "unfunded" : "unknown";
}
