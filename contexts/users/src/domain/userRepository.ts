import type { LoginInstallation } from "./devices/loginDevice.types";
import type {
  LoginChallenge,
  ProfileUpdate,
  UserAvatar,
  UserCardRecord,
  UserProfile,
  VerifiedSession,
} from "./user.types";

export interface LoginExchange {
  readonly installation?: LoginInstallation;
  readonly challengeId: string;
  readonly newUserId: string;
  readonly accessTokenHash: string;
  readonly accessExpiresAt: string;
  readonly refreshTokenHash: string;
  readonly now: string;
  readonly expiresAt: string;
}

/** 一次 refresh 轮换：旧 refresh token 换成新的一对（ADR-0249）。 */
export interface SessionRotation {
  readonly refreshTokenHash: string;
  readonly nextAccessTokenHash: string;
  readonly nextRefreshTokenHash: string;
  /** 新 access token 的寿命上限；落库时不超过会话到期时间。 */
  readonly accessExpiresAt: string;
  /** `client = mobile` 的会话顺延到此（闲置过期）；web / desktop 不顺延。 */
  readonly idleExpiresAt: string;
  readonly now: string;
  /** 宽限起点 = now − 宽限：「上一个」refresh 晚于此刻被换掉才算网络重试，否则判被盗。 */
  readonly reuseGraceSince: string;
  /** 退役 refresh 的保留起点 = now − 保留期：更早退役的再出现按不认识处理（`invalid`），不再判被盗。 */
  readonly retiredSince: string;
}

export interface RotatedSession {
  readonly userId: string;
  readonly accessExpiresAt: string;
  readonly sessionExpiresAt: string;
}

/**
 * 一次 refresh 的结局：`rotated` = 当前 refresh 轮换或宽限内再签；`compromised` = 重用判被盗、会话已结束
 * （含此前已因被盗结束的会话的任意 refresh）；`expired` = 会话未结束但已到期（mobile 闲置过期 /
 * web·desktop 到了 agent 有效期）；`invalid` = 不认识 / 会话已因其他原因结束。
 */
export type RefreshOutcome =
  | { readonly kind: "rotated"; readonly session: RotatedSession }
  | { readonly kind: "compromised" }
  | { readonly kind: "expired" }
  | { readonly kind: "invalid" };

export interface UsernameClaim {
  readonly username: string;
  readonly userId: string;
  readonly heldUntil: string | null;
}

/** 按名字前缀搜到的一条 Sigla 用户（ADR-0251）；`showTradingStats` 决定对外是否带地址。 */
export interface UserSearchRecord {
  readonly userId: string;
  readonly username: string;
  readonly displayName: string | null;
  readonly walletAddress: string;
  readonly avatar: UserAvatar;
  readonly followerCount: number;
  readonly showTradingStats: boolean;
}

/** 推荐接口按地址批量反查：在搜索记录上多带「可被发现」位，一处查询同时服务身份叠加与隐私过滤。 */
export interface UserTraderRecord extends UserSearchRecord {
  readonly discoverable: boolean;
}

/** 关注计数（SIGLA-1933：权威在 SOCIAL_DB `user_social_counters`）。 */
export interface FollowCounts {
  readonly followers: number;
  readonly following: number;
}

/**
 * 资料读面的关注计数端口：关注图归 social（ADR-0235 决策 2），users 不认识 SOCIAL_DB，由装配方（apps/server）接线。
 * 没有计数的用户不出现在结果里（按 0 算）。
 */
export interface FollowCountSource {
  countsOf(userIds: readonly string[]): Promise<ReadonlyMap<string, FollowCounts>>;
}

export interface UserRepository {
  saveChallenge(challenge: LoginChallenge): Promise<void>;
  findChallenge(id: string): Promise<LoginChallenge | null>;
  exchangeLogin(input: LoginExchange): Promise<string | null>;
  findSession(tokenHash: string, now: string): Promise<string | null>;
  findSessionIdentity(tokenHash: string, now: string): Promise<VerifiedSession | null>;
  revokeSession(tokenHash: string, now: string): Promise<void>;
  /**
   * 原子轮换 + 重用检测（ADR-0249 §2）：判定与写入（轮换 / 宽限再签 / 结束会话）在同一事务里完成，
   * 并发刷新同一个 refresh 时结果确定（先到的轮换，后到的落进宽限）。
   */
  rotateRefreshToken(rotation: SessionRotation): Promise<RefreshOutcome>;
  revokeSessions(userId: string, now: string): Promise<void>;
  findUser(userId: string): Promise<UserProfile | null>;
  /** 当前用户名的取得时刻（ISO）；没有当前用户名 / 用户不存在 → null。私信请求门槛用（SIGLA-2138）。 */
  findUsernameAcquiredAt(userId: string): Promise<string | null>;
  /** 按钱包地址查用户（小写）；已注销用户不返回。 */
  findUserByWalletAddress(walletAddress: string): Promise<UserProfile | null>;
  /** 批量取「已命名 + 未注销」的用户资料（关注列表的对端）；查不到 / 不合格的 ID 不返回，顺序不保证。 */
  findNamedUsers(userIds: readonly string[]): Promise<readonly UserProfile[]>;
  /** 批量取卡片记录；查不到的 ID 不返回，顺序不保证。 */
  findUserCards(userIds: readonly string[]): Promise<readonly UserCardRecord[]>;
  findUsername(username: string): Promise<UsernameClaim | null>;
  /**
   * 交易员搜索用：按用户名 / 公开昵称前缀匹配，只返回「可被发现 + 已命名 + 未注销」的用户。
   * `query` 已由 application 层 trim + lower-case；前缀里的 `%` / `_` 由仓储转义。
   */
  searchUsers(query: string, limit: number): Promise<readonly UserSearchRecord[]>;
  /**
   * 当前用户名按前缀的 keyset 扫描（群成员列表搜索用，SIGLA-2329）：只回「未注销 + 当前持有」的用户名，按用户名升序，
   * `after` 之后（不含）。不看 discoverable——调用方已限定在同一个群的成员里。`prefix` 由调用方规范化为 `[a-z0-9]*`。
   */
  listUsernamesByPrefix(
    prefix: string,
    after: string | null,
    limit: number,
  ): Promise<readonly { readonly userId: string; readonly username: string }[]>;
  /** 推荐接口按地址批量反查：只返回「已命名 + 未注销」的用户（地址小写）。 */
  findTraderRecordsByAddresses(addresses: readonly string[]): Promise<readonly UserTraderRecord[]>;
  /** 交易员搜索的隐私过滤：这些地址里属于 `discoverable = 0` 的已命名用户（地址小写）。 */
  findIndiscoverableAddresses(addresses: readonly string[]): Promise<ReadonlySet<string>>;
  updateProfile(userId: string, update: ProfileUpdate, now: string): Promise<void>;
  /**
   * 把头像切到 `uploadKey`（上传对象 key），`null` = 回默认预设；返回被替换掉的上传 key（没有则 null），
   * 由调用方在库写成功后删旧对象。
   */
  replaceAvatar(userId: string, uploadKey: string | null, now: string): Promise<string | null>;
  claimUsername(userId: string, username: string, now: number): Promise<void>;
}
