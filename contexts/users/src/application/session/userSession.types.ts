import type { FavoriteNetwork } from "../../domain/favorites/favorites.types";
import type {
  ProfileUpdate,
  UserBlock,
  UserFollowing,
  UsernameAvailability,
  UserProfile,
} from "../../domain/user.types";
import type { UserApiErrorKind } from "../../domain/userApiError";
import type { FavoriteSyncApi } from "../favorites/favoriteSync.types";
import type { UserLoginSigner } from "../ports";
import type { UserSessionDependencies } from "./userSession";

/**
 * `ready` = **会话已建立**（本人资料由 React Query 的 `useUserProfile` 负责读取）；
 * `session-error` = 读安全存储失败，可显式重试；`unavailable` = 该环境没配 API origin。
 */
export type UserSessionStatus =
  "idle" | "unavailable" | "signed-out" | "restoring" | "authorizing" | "ready" | "session-error";

export type UserSessionErrorKind = UserApiErrorKind | "storage" | "signer" | "identity-mismatch";

/**
 * 明确失效的原因；`null` = 主动未登录 / 从未登录，不是失效。
 * `expired` = 闲置过期（本机已过期或刷新收到 `SESSION_EXPIRED`）；
 * `compromised` = refresh token 重用被服务端判被盗、会话已整体结束（ADR-0249 §2）。
 */
export type UserSignedOutReason = "expired" | "invalid" | "compromised" | "explicit" | null;

/** 退出的本机 / 远端两段结果；`local-failed` 时**不得**把界面画成已退出。 */
export type UserSignOutNotice = "none" | "local-failed" | "remote-unconfirmed";

/**
 * 写结果未知时的当前身份回读投影（SIGLA-1632 用）：
 * 401 必须是 `sessionExpired`，不能并进 `failed`——否则会把「会话失效」误报成「核对失败」。
 */
export type UserProfileCheck =
  | { readonly status: "read"; readonly profile: UserProfile }
  | { readonly status: "sessionExpired" }
  | { readonly status: "failed" };

/**
 * 壳可渲染的会话快照——引用稳定（`useSyncExternalStore` 契约），每次状态变化整块替换。
 *
 * 🔒 两条版本轴：
 * - `revision`：**会话**版本，建立 / 退出 / 明确失效时自增；所有异步操作回包必须核对它；
 * - `walletEpoch`：**账户切换**版本，每次绑定地址实际变化自增（A→B→A 也会变）。
 *   页面进入时记下它，任何实际切换都作废旧流程——不能只比地址（A→B→A 地址相等）。
 */
export interface UserSessionSnapshot {
  readonly status: UserSessionStatus;
  readonly walletAddress: string | null;
  readonly apiOrigin: string | null;
  readonly userId: string | null;
  readonly sessionPresent: boolean;
  readonly signedOutReason: UserSignedOutReason;
  readonly signOutNotice: UserSignOutNotice;
  readonly signingOut: boolean;
  readonly error: UserSessionErrorKind | null;
  /** 当前构建是否具备登录能力（受限原生签名已接线）。 */
  readonly loginAvailable: boolean;
  readonly revision: number;
  readonly walletEpoch: number;
}

/** 明确结束的一条用户身份（非 secret）：给壳按身份清本人资料缓存，不携带 token。 */
export interface ClearedUserSessionIdentity {
  readonly apiOrigin: string;
  readonly walletAddress: string;
  readonly userId: string;
}

export interface UserSessionControllerDeps extends UserSessionDependencies {
  /** `null` = 本构建没有受限原生登录签名能力；入口据此保持关闭，不展示不可用按钮。 */
  readonly signer: UserLoginSigner | null;
  /**
   * 一条会话**明确结束**（显式退出 / 401 失效 / 移除钱包）时回调，即使当时已经切到别的身份。
   * 只给非 secret 身份，用于清该身份的内存资料；不承担 UI 状态或通用事件总线职责。
   */
  readonly onSessionCleared?: (identity: ClearedUserSessionIdentity) => void;
  /** 逐次解析：壳 bootstrap 可能晚于本模块求值。`null` = 该环境没配 API origin。 */
  readonly resolveApiOrigin: () => string | null;
  readonly now: () => number;
  /**
   * 跨执行上下文的刷新互斥（web 多标签页共用一份持久记录，壳用 `navigator.locks` 实现）：同一 `key`（一条身份）
   * 的「读最新记录 → 刷新 → 写回」整段串行，后到的标签读到前一个刚写回的 refresh，不重放已换掉的那枚（ADR-0249 §4）。
   * 不给 = 只有本进程一个 controller（mobile），直接执行。
   */
  readonly refreshLock?: <T>(key: string, task: () => Promise<T>) => Promise<T>;
}

export interface UserSessionController {
  getFollowing(userId: string): Promise<UserFollowing>;
  followUser(userId: string): Promise<UserFollowing>;
  unfollowUser(userId: string): Promise<UserFollowing>;
  getBlock(userId: string): Promise<UserBlock>;
  blockUser(userId: string): Promise<UserBlock>;
  unblockUser(userId: string): Promise<UserBlock>;
  subscribe(listener: () => void): () => void;
  snapshot(): UserSessionSnapshot;
  /** 活跃账户变化时由壳调用；地址或环境实际变化才重置并恢复。 */
  bindWallet(walletAddress: string | null): void;
  /**
   * 首次引导离开时可取消；迟到的挑战不得再拉起签名或写回会话。
   * `quiet`：失败只回 `signed-out`、不留 `error`（建号即登录的后台尝试，ADR-0362 决定 4：失败不出任何错误 UI）。
   */
  login(signal?: AbortSignal, options?: { readonly quiet?: boolean }): Promise<void>;
  /** 读取安全存储失败 / API 环境恢复后的显式重试（不依赖换钱包）。 */
  retrySession(): Promise<void>;
  signOut(): Promise<void>;
  /**
   * React Query 的 queryFn：按当前身份读取本人资料并做 userId / 钱包地址核验。
   * 身份在途中换掉 ⇒ `superseded`；401 / 身份错配 ⇒ 清当前会话后抛错。
   */
  readProfile(): Promise<UserProfile>;
  /** 当前身份回读，401 显式投影为 sessionExpired（SIGLA-1632 的「核对」）。 */
  readProfileForCheck(): Promise<UserProfileCheck>;
  /** 修改昵称 / 头像；成功后返回经身份核验的本人资料。SIGLA-1633 消费。 */
  updateProfile(update: ProfileUpdate): Promise<UserProfile>;
  /** 上传（`image`）或移除（`null`）头像；成功后返回经身份核验的本人资料。 */
  setAvatar(image: Blob | null): Promise<UserProfile>;
  /**
   * 修改用户名；成功后返回经身份核验的本人资料。SIGLA-1632 消费。
   * 网络失败 = 写入是否完成未知：调用方可用 `readProfileForCheck` 回读核对，或按 README 允许
   * 对**同一目标**手动幂等重试；这里不把同目标重试封死。
   */
  setUsername(username: string): Promise<UserProfile>;
  /** 用户名占用查询（身份作用域）；SIGLA-1632 消费。 */
  checkUsernameAvailability(username: string): Promise<UsernameAvailability>;
  /**
   * 会话外的请求方（Bot / 推送 / 待签等）即时取当前 access token（只在内存，ADR-0249）：过期则单飞刷新。
   * 没有会话 ⇒ `not-authenticated`；会话已失效 ⇒ 清会话后抛 `unauthorized`；临时失败原样抛出。
   */
  readAccessToken(): Promise<string>;
  /**
   * 会话外的请求被服务端拒（401 / WS 4001）后刷新一次：`true` = 会话仍在、换出了新 access，可重试；
   * `false` = 没有会话或会话已明确失效并已清理。临时失败原样抛出。
   */
  refreshAfterRejection(): Promise<boolean>;
  /** 移除 / 重置钱包：只等本机清理；远端撤销后台尽力，不阻塞账户后续密钥删除。 */
  forgetWallet(walletAddress: string): Promise<void>;
  /**
   * 收藏同步的读写（SIGLA-1709，ADR-0205）：绑在**此刻这条会话**上，没有会话给 `null`。会话一换（切身份 / 重新登录 /
   * 退出），旧绑定的请求不再发出、迟到结果不发布（`superseded`）；401 只结束发起它的那条会话。
   */
  favoriteSyncApi(network: FavoriteNetwork): FavoriteSyncApi | null;
}

export const IDLE_SNAPSHOT: Omit<UserSessionSnapshot, "loginAvailable"> = {
  status: "idle",
  walletAddress: null,
  apiOrigin: null,
  userId: null,
  sessionPresent: false,
  signedOutReason: null,
  signOutNotice: "none",
  signingOut: false,
  error: null,
  revision: 0,
  walletEpoch: 0,
};
