/**
 * spotWriteAck —— spot `/exchange` 写路径的 ack 分类 ACL（SIGLA-1238，镜像 perps `exchangeWriteAck`）。
 *
 * HL 对每个 L1 action 只回两种终态：`status:"ok"` = 已受理并生效，`status:"err"` = 明确拒绝；
 * SDK 把后者抛成 `ApiRequestError`、把发送前 schema 失败抛成 `ValidationError`。这两类之外
 * （传输断开 / 超时 / abort）**不携带 HL 的裁决**，已签名的 action 可能已落 L1 也可能没发出去：
 *   - `rejected`：确定没生效 ⇒ 可原样重试；
 *   - `unknown`：可能已生效 ⇒ 必须先按权威读模型 reconcile，期间不得重发。
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#modify-an-order
 */
import { ApiRequestError, HttpRequestError, ValidationError } from "@nktkas/hyperliquid";

import { classifyWalletError } from "@sigla/account/server";

export type SpotWriteAck = "rejected" | "unknown";

/** HTTP 429：HL 入口限流、请求未进撮合 ⇒ 确定没生效。其它非 2xx / 超时仍不带裁决。 */
function isRateLimited(error: unknown): boolean {
  return error instanceof HttpRequestError && error.response?.status === 429;
}

/** 钱包层明确拒签 / 未初始化与 HL `err` 同属「确定没发生」：签名都没出去，L1 上不可能有这笔 action。 */
export function classifySpotWriteError(error: unknown): SpotWriteAck {
  const definite =
    error instanceof ApiRequestError ||
    error instanceof ValidationError ||
    isRateLimited(error) ||
    classifyWalletError(error) !== "unknown";
  return definite ? "rejected" : "unknown";
}

/** 写路径异常 → 可读原因；`ApiRequestError` 的 message 已是 HL 原文。 */
export function spotWriteErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
