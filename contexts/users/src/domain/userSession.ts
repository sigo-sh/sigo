import type { UserProfile } from "./user.types";

/**
 * 用户会话的客户端**持久**记录（SIGLA-1631 / ADR-0249）——**只在系统安全存储与本进程内存里**，不进普通 KV、
 * 不进 queryKey、不进日志。持久化的只有 refresh token 与非 secret 元数据；短期 access token 只在会话 controller 内存。
 *
 * `apiOrigin` 与 `walletAddress` 是这条记录的**绑定轴**：身份 / 环境任一不符，记录即不可用。
 * 读回时必须逐项核对（见 `userSessionMatchesTarget`），不能只信存储 key。
 */
export interface UserSessionRecord extends UserSessionRecordMetadata {
  /** 轮换式 refresh token：每用一次换一个新的，只用来调 `/auth/refresh`。 */
  readonly refreshToken: string;
}

export interface UserSessionRecordMetadata {
  /** 发行该凭据的 API origin（canonical，无尾斜杠）。 */
  readonly apiOrigin: string;
  /** ISO 8601：整条会话的到期时间（不是 access token 的）。 */
  readonly sessionExpiresAt: string;
  readonly userId: string;
  /** 规范化（小写）钱包地址。 */
  readonly walletAddress: string;
}

/** 会话要绑定的身份：哪个 API 环境下的哪个钱包。 */
export interface UserSessionTarget {
  readonly apiOrigin: string;
  readonly walletAddress: string;
}

/**
 * 会话读取结果——区分「没有」「明确过期」「可用」，不要用 null 把三者混成一件。
 *
 * `expired` 带回被条件删除的那条记录（非 secret 身份 + 凭据）：调用方要按**这条身份**
 * 清内存资料，不能拿「上一个绑定过的身份」代替（A→B→A 时那样会清掉仍有效的 B）。
 */
export type UserSessionRestoreOutcome =
  | { readonly kind: "absent" }
  | { readonly kind: "expired"; readonly session: UserSessionRecord }
  | { readonly kind: "ready"; readonly session: UserSessionRecord };

/** 钱包地址在本模块的统一规范化：小写、去空白。服务端入库同样用小写，EIP-55 只用于展示。 */
export function normalizeUserWalletAddress(address: string): string {
  return address.trim().toLowerCase();
}

/**
 * 会话（不是 access token）是否已过期。
 *
 * 解析不出来的 `expiresAt` 按**过期**处理（安全侧失败）——宁可按未登录处理，也不拿一条
 * 期限不明的 token 去访问后端。
 */
export function isUserSessionExpired(session: UserSessionRecord, nowMs: number): boolean {
  const expiresAt = Date.parse(session.sessionExpiresAt);
  return !Number.isFinite(expiresAt) || expiresAt <= nowMs;
}

/** 记录是否仍属于这个目标（API 环境 + 规范化地址都必须逐字相等）。 */
export function userSessionMatchesTarget(
  session: UserSessionRecord,
  target: UserSessionTarget,
): boolean {
  return (
    session.apiOrigin === target.apiOrigin &&
    normalizeUserWalletAddress(session.walletAddress) === target.walletAddress
  );
}

/**
 * 本人响应必须属于这条会话：`userId` 相同且钱包地址与发起账户一致。
 *
 * 后端只对 `/me` 返回 `walletAddress`，这正是「token 被错配到别的账户」的唯一可核对证据；
 * 不一致时调用方必须丢弃响应并清会话，不能把别人的资料显示在当前账户下。
 */
export function userProfileBelongsToSession(
  profile: UserProfile,
  session: UserSessionRecord,
): boolean {
  return (
    profile.userId === session.userId &&
    normalizeUserWalletAddress(profile.walletAddress) === session.walletAddress
  );
}
