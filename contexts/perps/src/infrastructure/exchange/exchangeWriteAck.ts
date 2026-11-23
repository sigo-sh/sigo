/**
 * exchangeWriteAck —— HL `/exchange` 写路径的 ack 分类 ACL（SIGLA-498）。
 *
 * HL 对每个 L1 action 只回两种终态：`{"status":"ok", …}` = **已受理并生效**，
 * `{"status":"err","response":"<原因>"}` = **明确拒绝**；`updateLeverage` 的成功回包逐字是
 * `{'status': 'ok', 'response': {'type': 'default'}}`，见
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#update-leverage 。
 * SDK 把 `status: "err"` 抛成 `ApiRequestError`（`message` 即 HL 原文），把发送前的 schema
 * 失败抛成 `ValidationError`。
 *
 * 这两类之外的异常（传输层断开 / 超时 / abort / 钱包层拒签）**不携带 HL 的裁决**：已签名的
 * action 可能已经落到 L1，也可能根本没发出去。把它们当成拒绝正是「写成功却报失败」的第二个
 * 来源，因此分两档：
 *   - `rejected`：确定没生效 ⇒ 可以安全地原样重试；
 *   - `unknown`：可能已生效 ⇒ 必须先按权威读模型 reconcile，期间不得重发同一 action。
 */
import { ApiRequestError, HttpRequestError, ValidationError } from "@nktkas/hyperliquid";

import { classifyWalletError } from "@sigla/account/server";

/** 写请求相对 HL 的终态：确定被拒 vs 可能已生效。 */
export type ExchangeWriteAck = "rejected" | "unknown";

/** HTTP 429：HL 在入口限流、请求未进撮合 ⇒ 确定没生效（SIGLA-1231）。其它非 2xx / 超时仍不带裁决。 */
function isRateLimited(error: unknown): boolean {
  return error instanceof HttpRequestError && error.response?.status === 429;
}

/**
 * 把写路径异常分成「确定被拒」与「可能已生效」。
 *
 * 钱包层的明确拒签 / 未初始化（`classifyWalletError` 认得的那些）与 HL 的 `status:"err"` 同属
 * 「确定没发生」：签名都没出去，L1 上不可能有这笔 action。
 */
export function classifyExchangeWriteError(error: unknown): ExchangeWriteAck {
  const definite =
    error instanceof ApiRequestError ||
    error instanceof ValidationError ||
    isRateLimited(error) ||
    classifyWalletError(error) !== "unknown";
  return definite ? "rejected" : "unknown";
}

/** 写路径异常 → 可读原因；`ApiRequestError` 的 message 已是 HL 原文。 */
export function exchangeWriteErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
