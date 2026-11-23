// users 会话凭据的现读与 401 收口（SIGLA-1978 从 `webBotRuntime` 抽出）：Bot 与 strategy 两个 runtime 注入同一份，两边的
// 「所有者会话」类型各自定义（使用方定义契约），形状都满足这里的 `ReadyOwnerSession`。mobile 的同一件事在
// `apps/mobile/src/platform/users/userSessionAccess.ts`。
import type { RejectedUserSessionOutcome, UserFlowScope } from "@sigla/users";
import {
  sameUserFlowScope,
  sessionAccessFailureOf,
  settleRejectedSession,
  userFlowScopeOf,
} from "@sigla/users/shell";

import { webUserSession } from "./webUserSession";

/** 已就绪会话的非 secret 作用域（不含 token）。 */
export type ReadyOwnerSession = UserFlowScope & {
  readonly apiOrigin: string;
  readonly walletAddress: string;
};

/** `stale` = 实时 scope 已不是这次意图；`missing` = scope 当前但本机没有有效记录。 */
export type OwnerCredential =
  | { readonly kind: "ok"; readonly accessToken: string }
  | { readonly kind: "missing" }
  | { readonly kind: "stale" };

/** 实时 controller 是否仍停在这次意图的 scope（身份轴 + revision + walletEpoch）。 */
function isCurrentScope(session: UserFlowScope): boolean {
  return sameUserFlowScope(session, userFlowScopeOf(webUserSession.session.snapshot()));
}

/**
 * 每次请求前向 users 会话 controller 现取 access token（ADR-0249：只在内存，过期则静默刷新）；读前后各核实时 scope
 * （旧闭包不得拿新凭据）。临时失败（刷新时离线等）原样抛出，不当成会话失效。
 */
export async function readOwnerCredential(session: ReadyOwnerSession): Promise<OwnerCredential> {
  if (!isCurrentScope(session)) return { kind: "stale" };
  let accessToken: string;
  try {
    accessToken = await webUserSession.session.readAccessToken();
  } catch (error) {
    const failure = sessionAccessFailureOf(error);
    if (failure === null) throw error;
    return failure === "stale" ? { kind: "stale" } : { kind: "missing" };
  }
  if (!isCurrentScope(session)) return { kind: "stale" };
  return { kind: "ok", accessToken };
}

/**
 * 服务端拒绝这条会话的 access（401）后：先刷新一次——换出新 access 就算 `stale`（调用方下次取用即是新的）；
 * 刷新也被拒才结束会话（`cleared`）。只动发起时那条仍是当前的会话；刷新的预期内临时失败（离线 / 5xx / 429）不清会话、
 * 按 `stale` 交回，其余错误原样抛出（判据见 `settleRejectedSession`）。
 */
export async function settleRejectedOwnerSession(
  session: ReadyOwnerSession,
): Promise<RejectedUserSessionOutcome> {
  if (!isCurrentScope(session)) return "stale";
  return settleRejectedSession(webUserSession.session);
}
