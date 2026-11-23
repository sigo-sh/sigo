import { UserSessionOperationError } from "../../domain/userSessionError";
import type {
  UserSessionController,
  UserSessionSnapshot,
  UserSessionStatus,
  UserSignedOutReason,
} from "./userSessionController";

/**
 * 一次用户流程的非 secret 身份作用域（SIGLA-1631/1632/1633）。
 *
 * 只装「这次操作属于谁、属于哪一版会话」：API 环境 + 钱包 + 已验证 userId + 会话 revision
 * + 账户切换 epoch。**不含 token / 签名 / 任何凭据**，可以安全地进日志与比较。
 *
 * 为什么 revision 必须参与：A→B→A 回到同一 wallet/userId 时身份 key 相同，但旧 A 的请求
 * 已经不属于新 A 的会话；只比 identity 会把旧结果当成新会话结果。
 */
export interface UserFlowScope {
  readonly status: UserSessionStatus;
  readonly apiOrigin: string | null;
  readonly walletAddress: string | null;
  readonly userId: string | null;
  readonly sessionPresent: boolean;
  readonly signedOutReason: UserSignedOutReason;
  readonly revision: number;
  readonly walletEpoch: number;
}

export function userFlowScopeOf(snapshot: UserSessionSnapshot): UserFlowScope {
  return {
    status: snapshot.status,
    apiOrigin: snapshot.apiOrigin,
    walletAddress: snapshot.walletAddress,
    userId: snapshot.userId,
    sessionPresent: snapshot.sessionPresent,
    signedOutReason: snapshot.signedOutReason,
    revision: snapshot.revision,
    walletEpoch: snapshot.walletEpoch,
  };
}

export function sameUserFlowScope(
  left: UserFlowScope | null,
  right: UserFlowScope | null,
): boolean {
  return (
    left !== null &&
    right !== null &&
    left.status === right.status &&
    left.apiOrigin === right.apiOrigin &&
    left.walletAddress === right.walletAddress &&
    left.userId === right.userId &&
    left.sessionPresent === right.sessionPresent &&
    left.signedOutReason === right.signedOutReason &&
    left.revision === right.revision &&
    left.walletEpoch === right.walletEpoch
  );
}

/** effect 依赖用的稳定 key（只含非 secret 字段）。 */
export function userFlowScopeKey(scope: UserFlowScope): string {
  return [
    scope.status,
    scope.apiOrigin ?? "-",
    scope.walletAddress ?? "-",
    scope.userId ?? "-",
    scope.sessionPresent ? "1" : "0",
    scope.signedOutReason ?? "-",
    scope.revision,
    scope.walletEpoch,
  ].join("|");
}

/** 给定作用域的稳定 key（含 revision）；无作用域回 null。壳拿它当「会话一变即收起 / 重挂」的依赖。 */
export function userFlowScopeKeyOf(scope: UserFlowScope | null | undefined): string | null {
  return scope == null ? null : userFlowScopeKey(scope);
}

/**
 * 发 HTTP / 清存储 / 弹签名之前的前置闸：实时 controller 身份必须仍是发起时的 scope。
 * 失败抛 `superseded`——调用方丢弃结果，不得拿当前 B 的凭据执行 A 的意图。
 */
export function assertUserFlowScope(session: UserSessionController, expected: UserFlowScope): void {
  if (!sameUserFlowScope(expected, userFlowScopeOf(session.snapshot())))
    throw new UserSessionOperationError("superseded");
}

/**
 * 读操作 await 之后的归属判定：
 * - `same`：仍是发起时的 scope，可以发布结果；
 * - `invalidated`：该会话因本次 401 被明确失效（同环境 / 同钱包，sessionPresent=false，
 *   signedOutReason=invalid / expired / compromised）——401 语义应保留，不能改写成「被抢占」；
 * - `changed`：切到别的身份 / A→B→A 新 revision / 其他状态变化——结果必须丢弃。
 */
export function userFlowScopeAfterRead(
  session: UserSessionController,
  expected: UserFlowScope,
): "same" | "invalidated" | "changed" {
  const live = userFlowScopeOf(session.snapshot());
  if (sameUserFlowScope(live, expected)) return "same";
  if (
    !live.sessionPresent &&
    (live.signedOutReason === "invalid" ||
      live.signedOutReason === "expired" ||
      live.signedOutReason === "compromised") &&
    live.apiOrigin === expected.apiOrigin &&
    live.walletAddress === expected.walletAddress &&
    // 必须是同一账户切换 epoch，且只接受「本次预期 revision → 失效 revision」这一跳。
    // `invalidateSession` 只 revision += 1；同钱包 signOut→login→新会话再 401 时 revision
    // 已经跨多步，旧 A1 的晚 401 不能借用同 wallet 的 invalid 冒认成本次失效。
    live.walletEpoch === expected.walletEpoch &&
    live.revision === expected.revision + 1
  )
    return "invalidated";
  return "changed";
}
