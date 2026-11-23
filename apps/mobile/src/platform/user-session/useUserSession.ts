import type { SavedAccount } from "@sigla/account";
import {
  useUserSession as useCanonicalUserSession,
  useUserFlowScope,
  type UserFlowScope,
  type UserSessionSnapshot,
} from "@sigla/users";
import { sameUserFlowScope, userFlowScopeOf } from "@sigla/users/shell";

import { activeAccountStore } from "../auth/activeAccountStore";
import { mobileUserSession } from "../users/mobileUserSession";
import { isProfileCapabilityAvailable } from "../users/profileCapability";
import { userSessionMetadataOf, type UserSessionMetadata } from "../users/userSessionAccess";

/**
 * Bot 的会话门面（原 SIGLA-1654 的独立登录 / 存储已退役，SIGLA-1631 起统一到 users 控制器）。
 *
 * 读：同一条 canonical 会话（`@sigla/users` 的 `useUserSession`）投影成**非 secret 元数据**；
 * token 不在这里、不进 React state，请求时经 `readUserSessionCredential` 现读。
 * 写：登录只调 controller 的 `login()`——与 Profile 同一次兑换，不会再弹第二次签名。
 *
 * 迁移（SIGLA-1631）：SIGLA-1654 的旧会话按「网络 × master」存，无法证明 token 属于哪个 API origin，
 * 故**不静默迁移**；旧 token 不再读取，受影响用户重新登录一次即可。旧键只在明确结束本机身份时
 * （显式退出 / 401 失效 / 移除 / 重置）删除，日常登录不碰。
 */
export interface UserSessionState {
  /** undefined = 还在恢复本机会话；null = 没有有效会话。**不含 token**。 */
  readonly session: UserSessionMetadata | null | undefined;
  /**
   * 本平台 + 本网络能否签原生登录：`ready` = 可以（iOS testnet）；`platform` = 本平台未开放
   * （Android）；`network` = 本网络未开放（iOS mainnet）。入口据此保持关闭并说清原因。
   */
  readonly nativeLoginAvailability: "ready" | "platform" | "network";
  /** 读本机会话失败（`session` 此时是 undefined）：要给重试入口，它不会自己好。 */
  readonly sessionFailed: boolean;
  /**
   * 本账户的会话为什么失效（入口据此显示一行「点击重新登录」提示）：`expired` = 闲置过期，
   * `compromised` = 判定被盗已撤销（ADR-0249）；其余（未登录 / 主动退出 / 普通失效）为 null。
   */
  readonly signedOutNotice: SignedOutNotice | null;
  readonly retrySession: () => Promise<void>;
  readonly signIn: () => Promise<void>;
  readonly isSigningIn: boolean;
}

export type SignedOutNotice = "expired" | "compromised";

/** 登录没有完成（真实故障 / 非取消）：调用方提示一次、停在原地，不自动重签。 */
export class SignInFailed extends Error {
  constructor() {
    super("User sign-in did not complete");
    this.name = "SignInFailed";
  }
}

/** `account` = 活跃的可签账户；undefined（未登录）⇒ 不读、恒无会话。 */
export function useUserSession(account: SavedAccount | undefined): UserSessionState {
  const snapshot = useCanonicalUserSession();
  const metadata = userSessionMetadataOf(snapshot);
  // 这次 render 的意图：账户 + 非 secret flow scope。旧闭包（React 还没重渲染）必须拿它自证。
  const scope = useUserFlowScope();
  return {
    session: account === undefined ? null : sessionFor(snapshot, metadata, account.address),
    // 能力门两层：controller 的 `loginAvailable` 只说「这个构建接线了受限签名」（iOS）；
    // 本网络是否开放由壳的 profileCapability 判（本轮只有 testnet）。保持关闭，但把原因分开。
    nativeLoginAvailability: !snapshot.loginAvailable
      ? "platform"
      : isProfileCapabilityAvailable()
        ? "ready"
        : "network",
    sessionFailed: account !== undefined && snapshot.status === "session-error",
    signedOutNotice: account === undefined ? null : signedOutNoticeFor(snapshot, account.address),
    retrySession: () => mobileUserSession.retrySession(),
    signIn: () => signInWithScope(account, scope),
    isSigningIn: snapshot.status === "authorizing",
  };
}

/**
 * 会话投影：
 * - 已建立且就是这个账户 ⇒ 元数据；
 * - 恢复中 / 读存储失败 ⇒ undefined（Bot 显示加载，不误判成未登录）；
 * - 有账户但控制器还没绑定（`idle`，桥接滞后）⇒ undefined：这时的 null 会被当成登出，把本地副本和首页快照清掉；
 * - 已登录但账户还没绑到本屏账户（桥接滞后）⇒ undefined，避免拿 A 的会话当 B；
 * - 其余（未登录 / 不可用 / 签发中）⇒ null。
 */
function sessionFor(
  snapshot: UserSessionSnapshot,
  metadata: UserSessionMetadata | null,
  accountAddress: string,
): UserSessionMetadata | null | undefined {
  if (metadata !== null)
    return metadata.walletAddress === accountAddress.toLowerCase() ? metadata : undefined;
  if (
    snapshot.status === "idle" ||
    snapshot.status === "restoring" ||
    snapshot.status === "session-error"
  )
    return undefined;
  return null;
}

function signedOutNoticeFor(
  snapshot: UserSessionSnapshot,
  accountAddress: string,
): SignedOutNotice | null {
  if (snapshot.sessionPresent || snapshot.walletAddress !== accountAddress.toLowerCase())
    return null;
  return snapshot.signedOutReason === "expired" || snapshot.signedOutReason === "compromised"
    ? snapshot.signedOutReason
    : null;
}

/**
 * 用 render 时捕获的意图发起登录（controller 不抛）：
 * - 调用瞬间核对**实时** controller scope + 活跃账户地址：旧按钮不能替已经切过去的身份弹签名；
 * - 成功只在会话属于这次意图的钱包时算数（别的身份 ready 不算本次成功）；
 * - 用户取消 / 编排途中切账户 ⇒ 安静作废；
 * - 真实失败 ⇒ 抛 `SignInFailed` 让屏提示一次。
 */
async function signInWithScope(
  account: SavedAccount | undefined,
  intent: UserFlowScope,
): Promise<void> {
  if (account === undefined || !isProfileCapabilityAvailable()) return;
  const live = userFlowScopeOf(mobileUserSession.snapshot());
  if (!sameUserFlowScope(intent, live)) return;
  const active = activeAccountStore.read();
  if (active === undefined || active.address.toLowerCase() !== account.address.toLowerCase())
    return;

  const before = mobileUserSession.snapshot();
  await mobileUserSession.login();
  const after = mobileUserSession.snapshot();
  if (after === before) return;
  // 只有这次意图的钱包算成功；并发切到别的身份后变 ready 也不算失败。
  if (after.status === "ready") return;
  if (after.walletEpoch !== before.walletEpoch) return;
  if (after.status === "signed-out" && after.error === null) return;
  throw new SignInFailed();
}
