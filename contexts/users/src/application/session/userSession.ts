import type {
  ProfileUpdate,
  UsernameAvailability,
  UserSessionResult,
} from "../../domain/user.types";
import { UserApiError } from "../../domain/userApiError";
import { SESSION_TOKEN_PATTERN } from "../../domain/userRules";
import {
  isUserSessionExpired,
  normalizeUserWalletAddress,
  userProfileBelongsToSession,
  userSessionMatchesTarget,
  type UserSessionRecord,
  type UserSessionRestoreOutcome,
  type UserSessionTarget,
} from "../../domain/userSession";
import { UserSessionOperationError } from "../../domain/userSessionError";
import type { UserApi, UserLoginSigner, UserSessionStore } from "../ports";

/**
 * 会话编排的依赖：按 origin 取 API + 本机安全存储。签名器是**登录那一次**的额外输入，
 * 不进常驻依赖，免得把原生能力当成会话状态的一部分。
 */
export interface UserSessionDependencies {
  readonly apiForOrigin: (apiOrigin: string) => UserApi;
  readonly store: UserSessionStore;
}

/** 退出结果——本机清理与远端撤销分开；远端永不进入这个结果（后台尽力，不阻塞）。 */
export type UserLogoutOutcome = { readonly kind: "local-failed" } | { readonly kind: "signed-out" };

/** 只在 controller 内存里的短期 access token（ADR-0249），永不交给存储。 */
export interface UserAccessToken {
  readonly token: string;
  readonly expiresAtMs: number;
}

/** 一次签发 / 轮换的结果：持久记录（refresh token + 元数据）与内存里的 access token 分开交付。 */
export interface IssuedUserSession {
  readonly record: UserSessionRecord;
  readonly access: UserAccessToken;
}

/**
 * 读取本机保存的会话。
 *
 * - 没有记录 ⇒ `absent`；
 * - 记录的环境 / 地址对不上（实现未自校验时的兜底）或畸形 ⇒ 条件删除后 `absent`；
 * - 已过期 ⇒ 条件删除后 `expired`（只删自己读到的那条，不碰后来保存的新 token）；
 * - 否则原样返回，由调用方再向服务端核对。
 *
 * 🔒 目标核对（`userSessionMatchesTarget`）必须在应用层也做一遍，不能只信存储实现：记录一旦
 * 属于别的 origin / 地址却被当成当前身份，后续请求会拿这条 token 发往另一个环境。
 */
export async function restoreUserSession(
  deps: UserSessionDependencies,
  target: UserSessionTarget,
  nowMs: number,
): Promise<UserSessionRestoreOutcome> {
  let session: UserSessionRecord | null;
  try {
    session = await deps.store.read(target);
  } catch {
    throw new UserSessionOperationError("storage");
  }
  if (session === null) return { kind: "absent" };
  if (!userSessionMatchesTarget(session, target)) {
    await removeIfStillCurrent(deps, target, session.refreshToken);
    return { kind: "absent" };
  }
  if (isUserSessionExpired(session, nowMs)) {
    await removeIfStillCurrent(deps, target, session.refreshToken);
    return { kind: "expired", session };
  }
  return { kind: "ready", session };
}

/**
 * 主动登录的前半段：挑战 → 原生签名 → 兑换。**不写本机**——写存储与发布由 controller 在
 * 同一身份临界区里完成，保证过期写入的清理先于新的 restore 读到。
 *
 * 🔒 每个 await 回来、下一步副作用之前都核对发起身份：挑战回来若已换钱包，**不再弹原生确认**；
 * 签名回来若已换钱包，**不再兑换**；兑换后才失效的，凭据仅后台尽力撤销、不落盘，不等待远端。
 */
export async function exchangeUserSession(
  deps: UserSessionDependencies,
  target: UserSessionTarget,
  signer: UserLoginSigner,
  nowMs: number,
  isCurrent: () => boolean,
): Promise<IssuedUserSession> {
  const api = deps.apiForOrigin(target.apiOrigin);
  const challenge = await api.createLoginChallenge(target.walletAddress);
  requireCurrent(isCurrent);

  let signature: `0x${string}`;
  try {
    signature = await signer.signLoginMessage({
      walletAddress: target.walletAddress,
      challengeId: challenge.challengeId,
      ...(challenge.requestId === undefined ? {} : { requestId: challenge.requestId }),
      message: challenge.message,
    });
  } catch (error) {
    // 用户主动取消 ⇒ `cancelled`（controller 安静停回未登录，不提示错误）。
    // 其余原生失败 ⇒ `signer`，不自动重试，也不把挑战或 token 留下。
    if (signer.isCancellation?.(error) === true) throw new UserSessionOperationError("cancelled");
    throw new UserSessionOperationError("signer");
  }
  requireCurrent(isCurrent);

  const result = await api.createSession(challenge.challengeId, signature);
  const session = issuedSessionOf(result, target, nowMs);
  if (!isCurrent()) {
    // 兑换已经发生：凭据只后台撤销、不落本机，也不阻塞本机结束旧操作。
    void revokeQuietly(api, session.access.token);
    throw new UserSessionOperationError("superseded");
  }
  return session;
}

/**
 * 用持久记录里的 refresh token 换出新的一对（ADR-0249）。**不写本机**：写回与发布归 controller 的同一身份临界区。
 * 新的一对必须仍属于这条记录的 userId + 钱包，否则身份错配。
 */
export async function refreshUserSessionRecord(
  deps: UserSessionDependencies,
  record: UserSessionRecord,
  nowMs: number,
): Promise<IssuedUserSession> {
  const result = await deps.apiForOrigin(record.apiOrigin).refreshSession(record.refreshToken);
  const next = issuedSessionOf(result, record, nowMs);
  if (next.record.userId !== record.userId)
    throw new UserSessionOperationError("identity-mismatch");
  return next;
}

/** 读取本人资料，并核对它确实属于这条会话（userId + 钱包地址）。 */
export async function readOwnUserProfile(
  deps: UserSessionDependencies,
  session: UserSessionRecord,
  accessToken: string,
): Promise<Awaited<ReturnType<UserApi["getOwnProfile"]>>> {
  const profile = await deps.apiForOrigin(session.apiOrigin).getOwnProfile(accessToken);
  assertProfileBelongsToSession(profile, session);
  return profile;
}

/**
 * 退出当前钱包在本设备的会话：**只做本机**。
 *
 * 本机条件删除失败 ⇒ `local-failed`（保留会话、允许重试）；成功 ⇒ `signed-out`。
 * 远端撤销由调用方在本机完成后后台发起，**不 await**，也不把旧 token 留到以后补撤销。
 */
export async function logoutUserSession(
  deps: UserSessionDependencies,
  target: UserSessionTarget,
  session: UserSessionRecord,
): Promise<UserLogoutOutcome> {
  try {
    await deps.store.removeIfTokenMatches(target, session.refreshToken);
    return { kind: "signed-out" };
  } catch {
    return { kind: "local-failed" };
  }
}

/**
 * 移除钱包 / 重置钱包：只清本机（所有已知 API 环境），返回被删记录供调用方后台撤销。
 * 本地删除失败向上抛（聚合进既有本机清理失败反馈）；远端失败不进入这条路径。
 */
export async function clearUserWalletSessions(
  deps: UserSessionDependencies,
  walletAddress: string,
): Promise<readonly UserSessionRecord[]> {
  try {
    return await deps.store.removeAllForWallet(normalizeUserWalletAddress(walletAddress));
  } catch {
    throw new UserSessionOperationError("storage");
  }
}

/**
 * 后台尽力撤销（按每条记录自己的 origin 路由）；调用方不 await，失败也不阻塞本机清理。
 * 结束会话要用 access token：持久记录只有 refresh token，先换出一对再用新 access 撤销整条会话。
 */
export function revokeSessionsInBackground(
  deps: UserSessionDependencies,
  sessions: readonly UserSessionRecord[],
  nowMs: number,
): void {
  for (const session of sessions) void revokeRecordQuietly(deps, session, nowMs);
}

async function revokeRecordQuietly(
  deps: UserSessionDependencies,
  session: UserSessionRecord,
  nowMs: number,
): Promise<void> {
  try {
    const api = deps.apiForOrigin(session.apiOrigin);
    await revokeQuietly(api, (await refreshUserSessionRecord(deps, session, nowMs)).access.token);
  } catch {
    // 未知 origin / refresh 已失效等只影响远端撤销，绝不反向阻塞本机清理结果。
  }
}

/**
 * 修改昵称 / 头像（给 SIGLA-1633 的稳定写契约，本票不做编辑 UI）。
 *
 * `isCurrent` 在响应回来后才判断：响应属于发起时的身份才算数；否则抛 `superseded`，
 * 调用方丢弃提示，不把旧结果写进新账户。返回值已做 userId + 钱包地址核验。
 */
export async function updateOwnProfileForSession(
  deps: UserSessionDependencies,
  session: UserSessionRecord,
  accessToken: string,
  update: ProfileUpdate,
  isCurrent: () => boolean,
): Promise<Awaited<ReturnType<UserApi["updateOwnProfile"]>>> {
  const profile = await deps.apiForOrigin(session.apiOrigin).updateOwnProfile(accessToken, update);
  requireCurrent(isCurrent);
  assertProfileBelongsToSession(profile, session);
  return profile;
}

/** 上传（`image`）或移除（`null`）头像；响应属于发起时的身份才算数，同 `updateOwnProfileForSession`。 */
export async function setOwnAvatarForSession(
  deps: UserSessionDependencies,
  session: UserSessionRecord,
  accessToken: string,
  image: Blob | null,
  isCurrent: () => boolean,
): Promise<Awaited<ReturnType<UserApi["uploadOwnAvatar"]>>> {
  const api = deps.apiForOrigin(session.apiOrigin);
  const profile =
    image === null
      ? await api.removeOwnAvatar(accessToken)
      : await api.uploadOwnAvatar(accessToken, image);
  requireCurrent(isCurrent);
  assertProfileBelongsToSession(profile, session);
  return profile;
}

/** 修改用户名（给 SIGLA-1632 的稳定写契约，本票不做编辑 UI）。 */
export async function setOwnUsernameForSession(
  deps: UserSessionDependencies,
  session: UserSessionRecord,
  accessToken: string,
  username: string,
  isCurrent: () => boolean,
): Promise<Awaited<ReturnType<UserApi["setOwnUsername"]>>> {
  const profile = await deps.apiForOrigin(session.apiOrigin).setOwnUsername(accessToken, username);
  requireCurrent(isCurrent);
  assertProfileBelongsToSession(profile, session);
  return profile;
}

/** 用户名占用查询（非预约；提交结果仍以服务端为准）。 */
export async function checkUsernameAvailabilityForSession(
  deps: UserSessionDependencies,
  session: UserSessionRecord,
  accessToken: string,
  username: string,
  isCurrent: () => boolean,
): Promise<UsernameAvailability> {
  const availability = await deps
    .apiForOrigin(session.apiOrigin)
    .checkUsernameAvailability(accessToken, username);
  requireCurrent(isCurrent);
  return availability;
}

/** 本人响应与发起会话不符 ⇒ 安全失败；调用方必须清会话而不是展示这份资料。 */
function assertProfileBelongsToSession(
  profile: Awaited<ReturnType<UserApi["getOwnProfile"]>>,
  session: UserSessionRecord,
): void {
  if (!userProfileBelongsToSession(profile, session))
    throw new UserSessionOperationError("identity-mismatch");
}

function requireCurrent(isCurrent: () => boolean): void {
  if (!isCurrent()) throw new UserSessionOperationError("superseded");
}

function issuedSessionOf(
  result: UserSessionResult,
  target: UserSessionTarget,
  nowMs: number,
): IssuedUserSession {
  const accessExpiresAtMs = Date.parse(result.accessTokenExpiresAt);
  if (
    !SESSION_TOKEN_PATTERN.test(result.accessToken) ||
    !SESSION_TOKEN_PATTERN.test(result.refreshToken) ||
    !Number.isFinite(accessExpiresAtMs) ||
    !Number.isFinite(Date.parse(result.sessionExpiresAt)) ||
    normalizeUserWalletAddress(result.user.walletAddress) !== target.walletAddress
  )
    throw new UserApiError("malformed");
  const record: UserSessionRecord = {
    apiOrigin: target.apiOrigin,
    refreshToken: result.refreshToken,
    sessionExpiresAt: result.sessionExpiresAt,
    userId: result.user.userId,
    walletAddress: target.walletAddress,
  };
  if (isUserSessionExpired(record, nowMs) || accessExpiresAtMs <= nowMs)
    throw new UserApiError("malformed");
  return { record, access: { token: result.accessToken, expiresAtMs: accessExpiresAtMs } };
}

async function removeIfStillCurrent(
  deps: UserSessionDependencies,
  target: UserSessionTarget,
  token: string,
): Promise<void> {
  try {
    await deps.store.removeIfTokenMatches(target, token);
  } catch {
    // 条件删除失败不影响「这条会话不再使用」：绝不改成无条件删除去碰新 token。
  }
}

async function revokeQuietly(api: UserApi, accessToken: string): Promise<void> {
  try {
    await api.revokeSession(accessToken);
  } catch {
    // 401 = 这条 token 本来就不能再用了；其余失败也只影响远端，不阻塞本机。
  }
}
