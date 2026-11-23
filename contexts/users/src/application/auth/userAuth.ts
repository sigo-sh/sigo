import type { LoginInstallation } from "../../domain/devices/loginDevice.types";
import type { UserSessionResult, VerifiedSession } from "../../domain/user.types";
import { UserError } from "../../domain/userError";
import {
  ACCESS_TOKEN_TTL_MS,
  IDLE_EXPIRY_MS,
  REFRESH_REUSE_GRACE_MS,
  REUSE_EVIDENCE_RETENTION_MS,
  SESSION_TOKEN_PATTERN,
} from "../../domain/userRules";
import type { UserDependencies } from "../ports";

export async function createLoginChallenge(deps: UserDependencies, address: string, now: number) {
  const challenge = deps.proof.createChallenge(deps.proof.normalizeAddress(address), now);
  await deps.repository.saveChallenge(challenge);
  return {
    challengeId: challenge.challengeId,
    message: challenge.message,
    expiresAt: challenge.expiresAt,
  };
}

export async function createUserSession(
  deps: UserDependencies,
  id: string,
  signature: `0x${string}`,
  now: number,
  installation?: LoginInstallation,
): Promise<UserSessionResult> {
  const challenge = await deps.repository.findChallenge(id);
  if (
    !challenge ||
    challenge.expiresAt <= new Date(now).toISOString() ||
    challenge.createdAt > new Date(now).toISOString()
  )
    throw new UserError("CHALLENGE_INVALID");
  if (!(await deps.proof.verify(challenge, signature, now)))
    throw new UserError("INVALID_SIGNATURE");
  const accessToken = deps.credentials.randomToken();
  const refreshToken = deps.credentials.randomToken();
  // 钱包证明登录只签 mobile 会话：按闲置过期起算（ADR-0249）。
  const sessionExpiresAt = new Date(now + IDLE_EXPIRY_MS).toISOString();
  const accessTokenExpiresAt = new Date(now + ACCESS_TOKEN_TTL_MS).toISOString();
  const userId = await deps.repository.exchangeLogin({
    ...(installation ? { installation } : {}),
    challengeId: id,
    newUserId: deps.credentials.randomId(),
    accessTokenHash: await deps.credentials.hash(accessToken),
    accessExpiresAt: accessTokenExpiresAt,
    refreshTokenHash: await deps.credentials.hash(refreshToken),
    now: new Date(now).toISOString(),
    expiresAt: sessionExpiresAt,
  });
  if (!userId) throw new UserError("CHALLENGE_INVALID");
  const user = await deps.repository.findUser(userId);
  if (!user) throw new Error("Committed user missing");
  return { accessToken, accessTokenExpiresAt, refreshToken, sessionExpiresAt, user };
}

/**
 * refresh 轮换（ADR-0249）：当前 refresh token 换出新的一对，旧 access 立即失效、旧 refresh 记为「上一个」。
 * 「上一个」在换掉后 60 秒内再出现 ⇒ 再签一对（作废客户端没收到的那一对）；之后才出现、或更早的 refresh 出现
 * ⇒ 会话整体结束、`SESSION_COMPROMISED`。会话未结束但已到期 ⇒ `SESSION_EXPIRED`。形状不对 / 不认识 /
 * 会话已因其他原因结束 ⇒ `SESSION_INVALID`。mobile 会话每次刷新顺延到「现在 + 90 天」（闲置过期），web / desktop 不顺延。
 */
export async function refreshUserSession(
  deps: UserDependencies,
  refreshToken: string,
  now: number,
): Promise<UserSessionResult> {
  if (!SESSION_TOKEN_PATTERN.test(refreshToken)) throw new UserError("SESSION_INVALID");
  const accessToken = deps.credentials.randomToken();
  const nextRefreshToken = deps.credentials.randomToken();
  const outcome = await deps.repository.rotateRefreshToken({
    refreshTokenHash: await deps.credentials.hash(refreshToken),
    nextAccessTokenHash: await deps.credentials.hash(accessToken),
    nextRefreshTokenHash: await deps.credentials.hash(nextRefreshToken),
    accessExpiresAt: new Date(now + ACCESS_TOKEN_TTL_MS).toISOString(),
    idleExpiresAt: new Date(now + IDLE_EXPIRY_MS).toISOString(),
    now: new Date(now).toISOString(),
    reuseGraceSince: new Date(now - REFRESH_REUSE_GRACE_MS).toISOString(),
    retiredSince: new Date(now - REUSE_EVIDENCE_RETENTION_MS).toISOString(),
  });
  if (outcome.kind === "compromised") throw new UserError("SESSION_COMPROMISED");
  if (outcome.kind === "expired") throw new UserError("SESSION_EXPIRED");
  if (outcome.kind === "invalid") throw new UserError("SESSION_INVALID");
  const rotated = outcome.session;
  const user = await deps.repository.findUser(rotated.userId);
  if (!user) throw new UserError("SESSION_INVALID");
  return {
    accessToken,
    accessTokenExpiresAt: rotated.accessExpiresAt,
    refreshToken: nextRefreshToken,
    sessionExpiresAt: rotated.sessionExpiresAt,
    user,
  };
}

export async function authenticateUser(
  deps: UserDependencies,
  token: string,
  now: number,
): Promise<string> {
  const userId = await deps.repository.findSession(
    await deps.credentials.hash(token),
    new Date(now).toISOString(),
  );
  if (!userId) throw new UserError("SESSION_INVALID");
  return userId;
}

/**
 * 跨 Worker 会话验证（`apps/bot` 经 service binding RPC 调用，ADR-0188）：每次直查、不缓存，
 * 撤销 / 过期立即生效。形状不对、不存在、过期一律 `null`——调用方只需区分「有效 / 无效」。
 */
export async function verifySession(
  deps: Pick<UserDependencies, "repository" | "credentials">,
  token: string,
  now: number,
): Promise<VerifiedSession | null> {
  if (!SESSION_TOKEN_PATTERN.test(token)) return null;
  return deps.repository.findSessionIdentity(
    await deps.credentials.hash(token),
    new Date(now).toISOString(),
  );
}

export async function revokeCurrentSession(
  deps: UserDependencies,
  token: string,
  now: number,
): Promise<void> {
  await deps.repository.revokeSession(
    await deps.credentials.hash(token),
    new Date(now).toISOString(),
  );
}
