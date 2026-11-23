import { normalizeUserWalletAddress } from "../../domain/userSession";
import type { UserSessionSnapshot } from "./userSessionController";

/** 本人资料的 queryKey 前缀；落盘 allowlist 不含它（资料只在本次 App 内存里）。 */
const USER_PROFILE_QUERY_PREFIX = ["users", "me"] as const;

export interface UserProfileIdentity {
  readonly apiOrigin: string;
  readonly walletAddress: string;
  readonly userId: string;
}

/**
 * 本人资料 queryKey：**只含已验证身份**，不含 token、不含会话 revision。
 *
 * 不含 revision 是 A→B→A 只读保留的关键：切回同一钱包时命中同一份内存资料，
 * 临时失败可继续展示并标记未刷新；旧会话的响应按 controller 的 revision 守卫丢弃，
 * 不会把别的身份写进这个 key。
 */
export function userProfileQueryKey(identity: UserProfileIdentity): readonly unknown[] {
  return [
    ...USER_PROFILE_QUERY_PREFIX,
    identity.apiOrigin,
    identity.walletAddress,
    identity.userId,
  ];
}

/**
 * 是否是某个钱包的本人资料 key（用于移除 / 重置钱包时按钱包清缓存，含**非活跃**钱包）。
 * 只认 `["users","me",origin,wallet,userId]` 这一种形状，不误伤其他 context 的缓存。
 */
export function userProfileQueryKeyMatchesWallet(
  queryKey: readonly unknown[],
  walletAddress: string,
): boolean {
  if (queryKey[0] !== "users" || queryKey[1] !== "me") return false;
  const keyWallet = queryKey[3];
  if (typeof keyWallet !== "string") return false;
  try {
    return keyWallet === normalizeUserWalletAddress(walletAddress);
  } catch {
    return false;
  }
}

/** 会话快照里的已验证身份；未登录 / 恢复中为 null。 */
export function userProfileIdentityOf(snapshot: UserSessionSnapshot): UserProfileIdentity | null {
  if (
    !snapshot.sessionPresent ||
    snapshot.apiOrigin === null ||
    snapshot.walletAddress === null ||
    snapshot.userId === null
  )
    return null;
  return {
    apiOrigin: snapshot.apiOrigin,
    walletAddress: snapshot.walletAddress,
    userId: snapshot.userId,
  };
}

export function sameUserProfileIdentity(
  left: UserProfileIdentity | null,
  right: UserProfileIdentity | null,
): boolean {
  return (
    left !== null &&
    right !== null &&
    left.apiOrigin === right.apiOrigin &&
    left.walletAddress === right.walletAddress &&
    left.userId === right.userId
  );
}

/**
 * 是否到了「清掉该身份内存资料」的时刻：只有明确退出 / 明确失效 / 过期。
 * 单纯切走不删（A→B→A 还要用），临时失败也不删（只读保留）。
 */
export function profileRetentionClosed(snapshot: UserSessionSnapshot): boolean {
  return (
    !snapshot.sessionPresent &&
    (snapshot.signedOutReason === "explicit" ||
      snapshot.signedOutReason === "invalid" ||
      snapshot.signedOutReason === "expired" ||
      snapshot.signedOutReason === "compromised")
  );
}
