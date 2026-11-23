import type {
  FavoriteChange,
  FavoriteNetwork,
  FavoritePage,
  FavoriteResult,
} from "../domain/favorites/favorites.types";
import type {
  FollowDirection,
  FollowPage,
  LoginChallenge,
  ProfileUpdate,
  PublicUserProfile,
  TraderLeaderboardEntry,
  TraderLeaderboardQuery,
  TraderRecommendationRow,
  TraderSearchRow,
  UserBlock,
  UserFollowing,
  UserLoginChallenge,
  UsernameAvailability,
  UserProfile,
  UserSessionResult,
  VerifiedSession,
} from "../domain/user.types";
import type { UserRepository } from "../domain/userRepository";
import type { UserSessionRecord, UserSessionTarget } from "../domain/userSession";

export interface WalletProof {
  normalizeAddress(address: string): string;
  createChallenge(address: string, now: number): LoginChallenge;
  verify(challenge: LoginChallenge, signature: `0x${string}`, now: number): Promise<boolean>;
}

export interface UserCredentials {
  randomId(): string;
  randomToken(): string;
  hash(value: string): Promise<string>;
}

/**
 * 头像对象存储端口（R2 在 `apps/server` 装配）。key = `avatars/<userId>/<随机>.<ext>`，不可变。
 * `deleteAllFor` 供注销编排（SIGLA-1925）整体清理该用户全部头像对象。
 */
export interface AvatarStore {
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  /** 对象不存在也成功（幂等）。 */
  delete(key: string): Promise<void>;
  deleteAllFor(userId: string): Promise<void>;
  /** 上传头像 key → 公开 URL（依赖公开媒体 origin 配置）。 */
  avatarUrlOf(key: string): string;
}

export interface UserDependencies {
  readonly repository: UserRepository;
  readonly proof: WalletProof;
  readonly credentials: UserCredentials;
}

/**
 * `apps/server` 发布给 `apps/bot` 的会话验证 RPC 契约（service binding → `WorkerEntrypoint`
 * 命名入口，ADR-0188）。契约前后兼容；要改先发 server 再发 bot。
 * `bearer` = `Authorization: Bearer` 后的 token 原文；无效一律 `null`，用户库不可用时抛错。
 */
export interface UserSessionVerifier {
  verifySession(bearer: string): Promise<VerifiedSession | null>;
  verifySessionReference?(userId: string, sessionId: string): Promise<boolean>;
}

/**
 * `apps/server` 发布给 `apps/bot` 的 Leaderboard 读 RPC（service binding → `WorkerEntrypoint` 命名入口，SIGLA-2109）。
 * 榜单缓存、系统账户排除与隐私过滤只在 server 执行；bot 不另写解码，也不碰 USER_DB。
 * 上游榜单读失败返回 `null`（调用方降级为结构化 `connector_unavailable`）；用户库不可用时抛错。
 */
export interface TraderLeaderboardReader {
  readTraderLeaderboard(
    query: TraderLeaderboardQuery,
  ): Promise<readonly TraderLeaderboardEntry[] | null>;
}

/**
 * 用户 API 的客户端端口（SIGLA-1631）——application 只认这些语义，不认 ky / HTTP。
 *
 * 🔒 每个方法都只对**它所属的 origin** 发请求（由 `UserApiProvider.forOrigin` 绑定）；token 只进
 * `Authorization` 头。响应允许未知字段，但拒绝缺失 / 类型错误的必需字段。
 */
export interface PublicUserApi {
  listFollows(
    userId: string,
    direction: FollowDirection,
    cursor: string | null,
    limit: number,
  ): Promise<FollowPage>;
  getPublicProfile(userId: string): Promise<PublicUserProfile>;
  findPublicUser(username: string): Promise<PublicUserProfile>;
  /** 地址身份反查：仅公开交易表现的命名用户返回身份，否则 `null`（ADR-0251）。 */
  findPublicUserByAddress(address: string): Promise<PublicUserProfile | null>;
  /** 交易员搜索（ADR-0251）：Sigla 用户与 Leaderboard 合并后的结果，`@` 由壳剥掉。 */
  searchTraders(query: string): Promise<readonly TraderSearchRow[]>;
  /** 搜索空态的推荐交易员（SIGLA-2105）：30D 榜单过滤后的前 N 条，Sigla 公开用户叠身份。 */
  listRecommendedTraders(): Promise<readonly TraderRecommendationRow[]>;
}

export interface UserApi extends PublicUserApi {
  getFollowing(accessToken: string, userId: string): Promise<UserFollowing>;
  followUser(accessToken: string, userId: string): Promise<UserFollowing>;
  unfollowUser(accessToken: string, userId: string): Promise<UserFollowing>;
  getBlock(accessToken: string, userId: string): Promise<UserBlock>;
  blockUser(accessToken: string, userId: string): Promise<UserBlock>;
  unblockUser(accessToken: string, userId: string): Promise<UserBlock>;
  createLoginChallenge(walletAddress: string): Promise<UserLoginChallenge>;
  createSession(challengeId: string, signature: string): Promise<UserSessionResult>;
  /** refresh 轮换（ADR-0249）：换出新的一对；旧 access / refresh 随即失效。会话失效 ⇒ `unauthorized`。 */
  refreshSession(refreshToken: string): Promise<UserSessionResult>;
  getOwnProfile(accessToken: string): Promise<UserProfile>;
  updateOwnProfile(accessToken: string, update: ProfileUpdate): Promise<UserProfile>;
  /** 上传头像（已裁剪压缩好的图片二进制）；成功返回更新后的本人资料。 */
  uploadOwnAvatar(accessToken: string, image: Blob): Promise<UserProfile>;
  /** 移除上传头像回默认；幂等。 */
  removeOwnAvatar(accessToken: string): Promise<UserProfile>;
  setOwnUsername(accessToken: string, username: string): Promise<UserProfile>;
  checkUsernameAvailability(accessToken: string, username: string): Promise<UsernameAvailability>;
  /** 用 access token 结束整条会话（access + refresh 一起失效）；未知 / 过期 token 仍是成功（幂等）。 */
  revokeSession(accessToken: string): Promise<void>;
  readFavorites(
    accessToken: string,
    network: FavoriteNetwork,
    cursor: string | null,
  ): Promise<FavoritePage>;
  syncFavorites(
    accessToken: string,
    network: FavoriteNetwork,
    operations: readonly FavoriteChange[],
  ): Promise<{ readonly results: readonly FavoriteResult[] }>;
}

/**
 * 按 API origin 取客户端（SIGLA-1631）。
 *
 * 🔒 会话记录自带 `apiOrigin`，所有请求（含退出、按钱包清所有环境）必须使用**记录所属环境**的
 * 客户端；未知 / 非法 origin 安全失败（`unavailable`），不在全局环境变化后把旧 token 发错地方。
 */
export interface UserApiProvider {
  forOrigin(apiOrigin: string): UserApi;
}

/**
 * 本机安全存储端口（SIGLA-1631）——token 只能落系统安全存储（iOS Keychain），
 * 永不进普通 KV、queryKey、日志或错误上报。**只存 refresh token 与非 secret 元数据**：
 * controller 从不把 access token 交给 `write`（ADR-0249）。
 *
 * 🔒 条件删除与同 key 串行是**接口语义**，不是某个实现的优化：旧 401 / 旧登录清理晚到、A→B→A、
 * 移除与在途写入并发时，无条件删除会删掉后来保存的新 token。实现必须让同一 target 的
 * read / write / removeIfTokenMatches 串行，并在存储层内部完成“读到的畸形记录”清理。
 */
export interface UserSessionStore {
  read(target: UserSessionTarget): Promise<UserSessionRecord | null>;
  write(target: UserSessionTarget, session: UserSessionRecord): Promise<void>;
  /**
   * 只有当前存储的记录仍持有 `token`（记录里的 refresh token）时才删除；
   * 返回是否真的删除。
   */
  removeIfTokenMatches(target: UserSessionTarget, token: string): Promise<boolean>;
  /**
   * 删除该钱包在**所有已知 API 环境**下的记录（移除钱包 / 重置钱包用），返回被删除的凭据
   * 供调用方后台尽力撤销。本地删除失败必须抛错——远端撤销失败不得代替本机清理成功。
   */
  removeAllForWallet(walletAddress: string): Promise<readonly UserSessionRecord[]>;
}

/**
 * 受限原生登录签名端口（SIGLA-1631；实现由 SIGLA-1630 的原生受限 SIWE 交付）。
 *
 * 🔒 刻意只收「服务端给的完整消息 + 服务端挑战标识」+ 当前钱包地址，不提供任意文本 / digest
 * 的通用签名口；`challengeId` / `requestId` / `message` 均原样透传，信任校验（域名 / URI /
 * chainId / 用途 / 结构 / 时效）归原生实现，这里不解析、不重建、不放宽。
 */
export interface UserLoginSigner {
  signLoginMessage(input: {
    readonly walletAddress: string;
    readonly challengeId: string;
    /** 服务端显式下发的 SIWE Request ID（有则原样带出）。 */
    readonly requestId?: string;
    readonly message: string;
  }): Promise<`0x${string}`>;
  /**
   * 这个签名失败是否**用户主动取消**（SIGLA-1631）：取消不是故障——不自动重试、不提示错误，
   * 界面安静停在「使用当前钱包继续」。真实拒签 / 原生故障必须返回 false，继续按 signer 失败提示。
   * 不实现 = 所有失败都按真实故障处理（失败关闭，不把故障静默成取消）。
   */
  isCancellation?(error: unknown): boolean;
}
