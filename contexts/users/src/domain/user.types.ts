import type { SessionClient } from "./sign-requests/signRequest";

/**
 * 对客户端的头像（可辨识联合）：`preset` 只有 `default`；`upload` 的 `url` 由 server 按公开媒体 origin 拼好，
 * 客户端不拼 R2 地址。
 */
export type UserAvatar =
  | { readonly kind: "preset"; readonly id: "default" }
  | { readonly kind: "upload"; readonly url: string };

export interface PublicUser {
  readonly userId: string;
  readonly username: string;
  readonly displayName: string | null;
  readonly avatar: UserAvatar;
  readonly followerCount: number;
  readonly followingCount: number;
}

/**
 * 公开个人主页（ADR-0247）：在 `PublicUser` 上加简介、加入时间，以及**仅在「公开交易表现」打开时**才有的钱包地址。
 * 关闭时 `walletAddress` 字段不存在（server 把关），客户端据此不展示地址与交易表现。
 */
export interface PublicUserProfile extends PublicUser {
  readonly bio: string | null;
  /** 用户创建时间（ISO），展示到月。 */
  readonly joinedAt: string;
  readonly walletAddress?: string;
  /**
   * 运营账号（`badge = official`，ADR-0283 §6，SIGLA-2312）：群消息头与私信头显示官方徽章。
   * 可选：旧服务端没下发时按没有徽章容忍。
   */
  readonly badge?: UserBadge;
}

/**
 * 交易员搜索里的一行 Sigla 身份（ADR-0251）。`walletAddress` 只在「公开交易表现」打开时出现：
 * 关闭时连地址一起不给，客户端无从关联身份与链上地址。
 */
export interface TraderSearchUser {
  readonly userId: string;
  readonly username: string;
  readonly displayName: string | null;
  readonly avatar: UserAvatar;
  readonly followerCount: number;
  /** 已公开交易表现时才有的钱包地址（小写）。 */
  readonly walletAddress?: string;
}

/**
 * 交易员搜索结果（ADR-0251）：Sigla 身份可选，Leaderboard 快照可选。
 * `address` 只在有公开地址时出现；`accountValue` / `monthPnl` 是榜单快照的十进制字符串，
 * 供搜索结果右侧展示 30D PnL，不构成金融状态权威（ADR-0083）。
 */
export interface TraderSearchRow {
  readonly address: string | null;
  readonly user: TraderSearchUser | null;
  readonly leaderboardName: string | null;
  readonly accountValue: string | null;
  readonly monthPnl: string | null;
}

/**
 * 搜索空态「Top traders · 30D」的推荐行（SIGLA-2105）：榜单快照 + 可选 Sigla 身份。
 * 只由 server 的推荐接口下发；`monthRoi` 是 30D 比例（0.124 = +12.4%）。
 */
export interface TraderRecommendationRow {
  readonly address: string;
  readonly user: TraderSearchUser | null;
  readonly leaderboardName: string | null;
  readonly monthPnl: string;
  readonly monthRoi: string;
}

/** HL stats leaderboard 的窗口（与 `@sigla/leaderboard` 的 `LeaderboardWindow` 同值；users 不依赖该 context）。 */
export const TRADER_LEADERBOARD_WINDOWS = ["day", "week", "month", "allTime"] as const;
export type TraderLeaderboardWindow = (typeof TRADER_LEADERBOARD_WINDOWS)[number];

/** 榜单排序指标：金额 / 比例 / 成交量。 */
export const TRADER_LEADERBOARD_METRICS = ["pnl", "roi", "volume"] as const;
export type TraderLeaderboardMetric = (typeof TRADER_LEADERBOARD_METRICS)[number];

/**
 * Bot 读 Leaderboard 的查询（SIGLA-2109）：窗口 + 指标 + 条数。币种不在参数里——HL stats leaderboard
 * 只有全站表现，没有币种维度（ADR-0251 / SIGLA-2109 实现决策）。
 */
export interface TraderLeaderboardQuery {
  readonly network: "mainnet" | "testnet";
  readonly window: TraderLeaderboardWindow;
  readonly metric: TraderLeaderboardMetric;
  readonly limit: number;
}

/**
 * 一条榜单交易员（SIGLA-2109）：地址、榜单名、公开交易表现的 Sigla 身份（关闭时 null），以及窗口内快照。
 * 数值是十进制字符串，只用于排序与展示榜单快照，不构成金融状态权威（ADR-0083）。
 */
export interface TraderLeaderboardEntry {
  readonly address: string;
  readonly leaderboardName: string | null;
  readonly user: TraderSearchUser | null;
  readonly pnl: string;
  readonly roi: string;
  readonly volume: string;
  readonly accountValue: string;
}

/** 头像来源：`preset` = 预设头像 id（集合见 `AVATAR_CHOICES`，现只有 `default`）；`upload` = R2 object key。 */
export type AvatarKind = "preset" | "upload";
/** 认证徽章：蓝 V / 黄 V，首版由运维脚本直写。 */
export type UserBadge = "none" | "verified" | "official";

/** 卡片读取的持久化记录（含私有的注销时间），只在 users 内部流转。 */
export interface UserCardRecord {
  readonly userId: string;
  /** 当前用户名；未命名用户为 null。 */
  readonly username: string | null;
  readonly displayName: string | null;
  readonly avatarKind: AvatarKind;
  readonly avatarKey: string;
  readonly badge: UserBadge;
  readonly deactivatedAt: string | null;
}

/**
 * 其他 context（首个是 social）展示一个用户所需的最小公开资料（ADR-0235 决策 11）。
 * 只经 `@sigla/users/server` 的 `findPublicUserCards` 取；已注销用户（`deactivated`）的资料一律隐藏。
 * `username === null` = 未命名用户，不能参与社交。
 */
export interface PublicUserCard {
  readonly userId: string;
  readonly username: string | null;
  readonly displayName: string | null;
  readonly avatarKind: AvatarKind;
  readonly avatarKey: string;
  readonly badge: UserBadge;
  readonly deactivated: boolean;
}

export interface UserProfile {
  readonly userId: string;
  readonly username: string | null;
  readonly displayName: string | null;
  readonly avatar: UserAvatar;
  readonly followerCount: number;
  readonly followingCount: number;
  readonly bio: string | null;
  /** 公开交易表现开关（ADR-0247）；无 `user_settings` 行 = 默认打开。 */
  readonly showTradingStats: boolean;
  /** 可被发现开关（ADR-0251）；无 `user_settings` 行 = 默认打开。关闭只影响搜索与推荐，不影响链接与关注。 */
  readonly discoverable: boolean;
  readonly walletAddress: string;
  readonly createdAt: string;
  readonly usernameChangeAvailableAt: string | null;
}

export interface ProfileUpdate {
  readonly displayName?: string | null;
  /** 1–160 字；`null` 或空串 = 清空（存 NULL）。 */
  readonly bio?: string | null;
  readonly showTradingStats?: boolean;
  readonly discoverable?: boolean;
}

export interface LoginChallenge {
  readonly challengeId: string;
  readonly walletAddress: string;
  readonly message: string;
  readonly createdAt: string;
  readonly expiresAt: string;
}

/**
 * 客户端拿到的挑战（SIGLA-1631）——服务端不把 `walletAddress` / `createdAt` 回给客户端，
 * 客户端只校验并展示 `message`，不自行拼消息。
 */
export interface UserLoginChallenge {
  readonly challengeId: string;
  /** SIWE Request ID（服务端若显式下发则原样带出；原生信任校验自行决定是否要求）。 */
  readonly requestId?: string;
  readonly message: string;
  readonly expiresAt: string;
}

/** 用户名占用查询（非预约；最终以提交结果为准）。 */
export interface UsernameAvailability {
  readonly username: string;
  readonly available: boolean;
}

/**
 * 随会话下发的权益（ADR-0236 决策 13）：BILLING_DB `entitlements` 的投影 + 该档位的 `plan_features`。执行方（bot / strategy /
 * social 的 DO）按 `version` 失效缓存、自己计数；`accessUntil` 为 null 表示不限期。用户没有 `entitlements` 行时按 `free`
 * 下发，`version` = 0（SIGLA-1950）。
 */
export interface SessionEntitlement {
  readonly planKey: string;
  readonly accessUntil: string | null;
  readonly version: number;
  /** 该档位的全部权益值（`feature_key` → limit 数量 / flag 0|1；null = 不限）。 */
  readonly features: Readonly<Record<string, number | null>>;
}

/** 会话验证的结果：所有者键 + 会话所属钱包（ADR-0189；bot 的所有者 DO 名 = `userId`，ADR-0188）。 */
export interface VerifiedSession {
  readonly userId: string;
  readonly walletAddress: string;
  readonly sessionId: string;
  /** 会话签发端（ADR-0197 §2）：`apps/bot` 据此查能力表；签发后不可改。 */
  readonly client: SessionClient;
  /** 当前权益；缺省 = 这次没装配上（BILLING_DB 未绑 / 读失败），执行方保留上一次的快照。只由 apps/server 的 SessionRpc 装配。 */
  readonly entitlement?: SessionEntitlement;
}

/**
 * 签发 / 轮换出的一对会话凭据（ADR-0249）：access token 短期（1 小时）只进客户端内存；refresh token 只用来调
 * `/auth/refresh`，由客户端存进系统安全存储。`sessionExpiresAt` 是整条会话的到期时间。
 */
export interface UserSessionResult {
  readonly accessToken: string;
  readonly accessTokenExpiresAt: string;
  readonly refreshToken: string;
  readonly sessionExpiresAt: string;
  readonly user: UserProfile;
}

export type FollowDirection = "followers" | "following";

export interface UserFollowing {
  readonly userId: string;
  readonly isFollowing: boolean;
}

export interface UserBlock {
  readonly userId: string;
  /** 当前用户是否屏蔽了该用户（只读屏蔽者自己的方向）。 */
  readonly isBlocked: boolean;
}

export interface FollowItem {
  readonly user: PublicUser;
  readonly followedAt: string;
}

export interface FollowPage {
  readonly items: readonly FollowItem[];
  readonly nextCursor: string | null;
}
