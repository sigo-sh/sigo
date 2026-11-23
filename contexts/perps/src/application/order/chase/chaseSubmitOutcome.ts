import type { OrderSubmissionOutcome } from "../submit/OrderSubmitter";
import type { ChaseSubmitResult } from "./ChaseRunner";

/**
 * 把统一 OrderSubmitter 结果无损收窄为 Chase 单腿结果。
 *
 * `expiresAtMs`（SIGLA-1319）：调用方在提交前读一次 `transactionExpiry.expiresAfter()` 传入——
 * unknown 腿需要这个协议 deadline 才能有界终态，kernel `ChaseRunner` 自己不知道 HL 的 15s 口径。
 */
export function toChaseSubmitResult(
  outcome: OrderSubmissionOutcome,
  fallbackAveragePrice: string,
  expiresAtMs?: number,
): ChaseSubmitResult {
  if (outcome.status === "unknown") {
    return {
      status: "unknown",
      ...(outcome.attempts[0] ? { cloid: outcome.attempts[0].cloid } : {}),
      ...(expiresAtMs !== undefined ? { expiresAtMs } : {}),
    };
  }
  if (outcome.status === "rejected") {
    const attempt = outcome.attempts[0];
    return {
      status: "rejected",
      reason: outcome.reason ?? attempt?.reason ?? "Order rejected",
      requestSent: attempt?.orderStatus !== "preDispatchRejected",
    };
  }
  const attempt = outcome.attempts[0];
  if (!attempt) return { status: "unknown" };
  if (attempt.orderStatus === "filled" && attempt.filledSize) {
    return {
      status: "filled",
      cloid: attempt.cloid,
      size: attempt.filledSize,
      averagePrice: attempt.averagePrice ?? fallbackAveragePrice,
    };
  }
  if (attempt.oid === undefined) return { status: "unknown" };
  return { status: "accepted", cloid: attempt.cloid, oid: attempt.oid };
}
