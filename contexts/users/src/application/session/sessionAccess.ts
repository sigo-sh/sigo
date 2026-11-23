import { isUnauthorizedUserApiError, UserApiError } from "../../domain/userApiError";
import {
  isSupersededUserSessionError,
  UserSessionOperationError,
} from "../../domain/userSessionError";
import type { UserSessionController } from "./userSession.types";

/**
 * 会话外请求方（Bot / 策略 / 推送 / 待签 / web 设备会话）向 controller 现取 access 失败时的分档（ADR-0249 §4）：
 * - `stale`：发起时的身份已换掉，结果作废，什么都别动；
 * - `rejected`：服务端拒了这条会话（refresh 也被拒，controller 已清本机记录）；
 * - `missing`：本机没有可用会话（未登录 / 身份错配等编排层结局）；
 * - `null`：不是会话结局（离线等临时失败或意料之外的错误）——调用方原样抛出，不据此当成会话失效。
 */
export type SessionAccessFailure = "stale" | "rejected" | "missing";

export function sessionAccessFailureOf(error: unknown): SessionAccessFailure | null {
  if (isSupersededUserSessionError(error)) return "stale";
  if (isUnauthorizedUserApiError(error)) return "rejected";
  return error instanceof UserSessionOperationError ? "missing" : null;
}

/** 被拒后收口的结局：`stale` = 会话仍在（换出了新 access，或刷新临时失败 / 期间换了身份）；`cleared` = 会话已结束并清理。 */
export type RejectedUserSessionOutcome = "cleared" | "stale";

/**
 * 服务端拒了这条会话的 access（401 / WS 4001）后刷新**一次**（不循环）：换出新 access ⇒ `stale`（调用方下次取用即是
 * 新的）；刷新也被拒 ⇒ controller 已结束会话 ⇒ `cleared`。只有预期内的临时失败（离线 / 5xx / 503 / 429）与「期间换了
 * 身份」按 `stale` 交回、不清会话；其余错误原样抛出，不吞。调用方负责先核对发起时的身份仍是当前身份。
 */
export async function settleRejectedSession(
  session: Pick<UserSessionController, "refreshAfterRejection">,
): Promise<RejectedUserSessionOutcome> {
  try {
    return (await session.refreshAfterRejection()) ? "stale" : "cleared";
  } catch (error) {
    if (isTransientUserApiError(error) || isSupersededUserSessionError(error)) return "stale";
    throw error;
  }
}

/** 稍后重试可能成功的传输 / 服务端失败：离线、5xx、服务不可用、限流。 */
function isTransientUserApiError(error: unknown): boolean {
  return (
    error instanceof UserApiError &&
    (error.kind === "network" ||
      error.kind === "server" ||
      error.kind === "unavailable" ||
      error.kind === "rate-limited")
  );
}
