import type { RejectedUserSessionOutcome, UserFlowScope, UserSessionSnapshot } from "@sigla/users";
import {
  sameUserFlowScope,
  sessionAccessFailureOf,
  settleRejectedSession,
  userFlowScopeOf,
} from "@sigla/users/shell";

import { mobileUserSession } from "./mobileUserSession";

/**
 * Bot 等模块消费的 users 会话面（SIGLA-1631 / ADR-0189）——**元数据进 React，token 只即时读**。
 *
 * 🔒 单一权威：会话状态与凭据都归 `mobileUserSession`（users 控制器）——access token 只在它的内存里，
 * Keychain 只有 refresh token（ADR-0249）。这里不缓存第二份状态、不复制登录 / 兑换 / 刷新 / 退出路径，只做三件事：
 * 1. `userSessionMetadataOf`：从快照投影出可进 queryKey / props 的非 secret 身份作用域；
 * 2. `readUserSessionCredential`：每次请求前向 controller 现取 access（过期则静默刷新），**取前后都核对实时 scope**；
 * 3. `settleRejectedUserSession`：服务端 401 时先刷新一次；刷新也被拒才结束「发起这次请求的那条会话」，旧 401 不动新会话。
 */

/**
 * 会话元数据 = 发起那次请求时的非 secret 身份作用域（复用 `@sigla/users` 的 flow scope 判据）：
 * `apiOrigin` / 钱包 / `userId` + `revision` + `walletEpoch`。**不含 token**。
 *
 * `revision` 必须参与：同钱包 signOut→login 后身份 key 相同，但旧请求已经不属于新会话；
 * 只比 identity 会把新凭据 / 新结果当成旧意图的。
 */
export type UserSessionMetadata = UserFlowScope & {
  readonly status: "ready";
  readonly apiOrigin: string;
  readonly walletAddress: string;
  readonly userId: string;
  readonly sessionPresent: true;
};

/** 会话已建立时的元数据；恢复中 / 未登录 / 不可用一律 null。 */
export function userSessionMetadataOf(snapshot: UserSessionSnapshot): UserSessionMetadata | null {
  if (
    snapshot.status !== "ready" ||
    !snapshot.sessionPresent ||
    snapshot.apiOrigin === null ||
    snapshot.walletAddress === null ||
    snapshot.userId === null
  )
    return null;
  return {
    ...userFlowScopeOf(snapshot),
    status: "ready",
    apiOrigin: snapshot.apiOrigin,
    walletAddress: snapshot.walletAddress,
    userId: snapshot.userId,
    sessionPresent: true,
  };
}

/**
 * 即时读取当前身份的 access token（只给请求当场用，调用方不得把它放进 state / queryKey / 日志）。
 *
 * - `stale`：controller 的实时 scope 已不是这次意图（切身份 / 同钱包重新登录 / 已退出）——
 *   旧闭包不得拿新凭据执行旧意图，await 前后各核一次，期间换 session 也不会读到新 token；
 * - `missing`：scope 仍是当前，但这条会话已没有可用凭据（refresh 被拒 / 已退出）；
 * - `ok`：controller 内存里的 access（过期已静默换新）。
 *
 * 临时失败（刷新时离线等）原样抛出：不据此当成会话失效。
 */
export type UserSessionCredentialRead =
  | { readonly kind: "ok"; readonly accessToken: string }
  | { readonly kind: "missing" }
  | { readonly kind: "stale" };

export async function readUserSessionCredential(
  metadata: UserSessionMetadata,
): Promise<UserSessionCredentialRead> {
  if (!isCurrentScope(metadata)) return { kind: "stale" };
  let accessToken: string;
  try {
    accessToken = await mobileUserSession.readAccessToken();
  } catch (error) {
    // 没有会话 / 身份错配（编排层错误）与 refresh 被拒一样：这条会话已没有可用凭据。
    const failure = sessionAccessFailureOf(error);
    if (failure === null) throw error;
    return failure === "stale" ? { kind: "stale" } : { kind: "missing" };
  }
  // await 期间可能已重新登录（同钱包新会话）/ 切身份 / 退出：旧意图不能拿新凭据。
  if (!isCurrentScope(metadata)) return { kind: "stale" };
  return { kind: "ok", accessToken };
}

/**
 * 服务端拒绝这条会话的 access（401 / WS 4001）后：先刷新一次（ADR-0249）——换出新 access 就算 `stale`
 * （被拒的那条已不是当前凭据，调用方下次取用即是新的）；刷新也被拒才结束会话（`cleared`）。
 * **只有发起时那条会话仍是当前会话**才动：A→B→A 回到同一钱包后旧请求的 401 晚到，不能刷新 / 清掉新会话。
 * 刷新的预期内临时失败（离线 / 5xx / 429）不清会话、按 `stale` 交回，其余错误原样抛出（判据见 `settleRejectedSession`）。
 */
export async function settleRejectedUserSession(
  metadata: UserSessionMetadata,
): Promise<RejectedUserSessionOutcome> {
  if (!isCurrentScope(metadata)) return "stale";
  return settleRejectedSession(mobileUserSession);
}

/** 实时 controller 是否仍停在这次意图的 scope（身份轴 + revision + walletEpoch）。 */
function isCurrentScope(metadata: UserSessionMetadata): boolean {
  return sameUserFlowScope(metadata, userFlowScopeOf(mobileUserSession.snapshot()));
}
