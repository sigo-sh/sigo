import { isFullAddress } from "@sigla/unified-search";

import type {
  FollowPage,
  PublicUser,
  PublicUserProfile,
  TraderRecommendationRow,
  TraderSearchRow,
  UserAvatar,
  UserBlock,
  UserFollowing,
  UserLoginChallenge,
  UsernameAvailability,
  UserProfile,
  UserSessionResult,
} from "../../domain/user.types";
import { UserApiError } from "../../domain/userApiError";
import { DEFAULT_AVATAR } from "../../domain/userRules";

/**
 * 用户 API 的 wire 解码（SIGLA-1631）。
 *
 * 规则（OpenAPI v1 兼容）：**允许未知字段**（服务端加字段不能让旧客户端整块失败），
 * 但**拒绝缺失 / 类型错误的已知必需字段**——尤其是 `walletAddress` / `userId`，它们是
 * 「这份资料属于谁」的唯一证据。解不出来一律 `malformed`，由编排层安全失败，不写入任何状态。
 */
export function decodeLoginChallenge(value: unknown): UserLoginChallenge {
  const body = objectOf(value);
  const requestId = body["requestId"];
  return {
    challengeId: textOf(body["challengeId"]),
    ...(typeof requestId === "string" && requestId.length > 0 ? { requestId } : {}),
    message: textOf(body["message"]),
    expiresAt: textOf(body["expiresAt"]),
  };
}

export function decodeSessionResult(value: unknown): UserSessionResult {
  const body = objectOf(value);
  return {
    accessToken: textOf(body["accessToken"]),
    accessTokenExpiresAt: textOf(body["accessTokenExpiresAt"]),
    refreshToken: textOf(body["refreshToken"]),
    sessionExpiresAt: textOf(body["sessionExpiresAt"]),
    user: decodeUserProfile(body["user"]),
  };
}

export function decodeUsernameAvailability(value: unknown): UsernameAvailability {
  const body = objectOf(value);
  const available = body["available"];
  if (typeof available !== "boolean") throw new UserApiError("malformed");
  return { username: textOf(body["username"]), available };
}

export function decodeUserProfile(value: unknown): UserProfile {
  const body = objectOf(value);
  return {
    userId: textOf(body["userId"]),
    username: nullableTextOf(body["username"]),
    displayName: nullableTextOf(body["displayName"]),
    avatar: avatarOf(body["avatar"]),
    followerCount: countOf(body["followerCount"]),
    followingCount: countOf(body["followingCount"]),
    bio: nullableTextOf(body["bio"]),
    showTradingStats: booleanOf(body["showTradingStats"]),
    // 旧 server 尚未下发该字段时按默认「可被发现」处理（无 user_settings 行 = 1），
    // 避免客户端先于 server 发布时整份资料解码失败。
    discoverable: body["discoverable"] === undefined ? true : booleanOf(body["discoverable"]),
    walletAddress: walletAddressOf(body["walletAddress"]),
    createdAt: textOf(body["createdAt"]),
    usernameChangeAvailableAt: nullableTextOf(body["usernameChangeAvailableAt"]),
  };
}

export function decodePublicUser(value: unknown): PublicUser {
  const body = objectOf(value);
  return {
    userId: textOf(body["userId"]),
    username: textOf(body["username"]),
    displayName: nullableTextOf(body["displayName"]),
    avatar: avatarOf(body["avatar"]),
    followerCount: countOf(body["followerCount"]),
    followingCount: countOf(body["followingCount"]),
  };
}

/** 地址反查的空结果（`null`）与公开卡片同形解码；`null` 不能当畸形响应。 */
export function decodeNullablePublicUserProfile(value: unknown): PublicUserProfile | null {
  return value === null ? null : decodePublicUserProfile(value);
}

/** 公开主页：`walletAddress` 缺席 = 对方未公开交易表现，不是 malformed；出现则必须是合法地址。 */
export function decodePublicUserProfile(value: unknown): PublicUserProfile {
  const body = objectOf(value);
  const address = body["walletAddress"];
  const badge = body["badge"];
  return {
    ...decodePublicUser(value),
    bio: nullableTextOf(body["bio"] ?? null),
    joinedAt: textOf(body["joinedAt"]),
    ...(address === undefined ? {} : { walletAddress: walletAddressOf(address) }),
    // 旧服务端没下发徽章：按没有处理，不把整份资料判成 malformed。
    ...(badge === "none" || badge === "verified" || badge === "official" ? { badge } : {}),
  };
}

export function decodeFollowPage(value: unknown): FollowPage {
  const body = objectOf(value);
  if (!Array.isArray(body["items"])) throw new UserApiError("malformed");
  return {
    items: body["items"].map((value: unknown) => {
      const item = objectOf(value);
      return { user: decodePublicUser(item["user"]), followedAt: textOf(item["followedAt"]) };
    }),
    nextCursor: nullableTextOf(body["nextCursor"]),
  };
}

export function decodeUserFollowing(value: unknown, userId: string): UserFollowing {
  const body = objectOf(value);
  if (body["userId"] !== userId || typeof body["isFollowing"] !== "boolean")
    throw new UserApiError("malformed");
  return { userId, isFollowing: body["isFollowing"] };
}

export function decodeUserBlock(value: unknown, userId: string): UserBlock {
  const body = objectOf(value);
  if (body["userId"] !== userId || typeof body["isBlocked"] !== "boolean")
    throw new UserApiError("malformed");
  return { userId, isBlocked: body["isBlocked"] };
}

/** 交易员搜索（ADR-0251）：列表可空字段按隐私规则缺省；任一已知字段类型不对即整体 malformed。 */
export function decodeTraderSearchRows(value: unknown): readonly TraderSearchRow[] {
  const body = objectOf(value);
  if (!Array.isArray(body["items"])) throw new UserApiError("malformed");
  return body["items"].map((item: unknown) => {
    const row = objectOf(item);
    const user = row["user"];
    return {
      address: nullableAddressOf(row["address"]),
      user: user === null ? null : decodeTraderSearchUser(user),
      leaderboardName: nullableTextOf(row["leaderboardName"]),
      accountValue: nullableDecimalOf(row["accountValue"]),
      monthPnl: nullableDecimalOf(row["monthPnl"]),
    };
  });
}

/** 搜索空态的推荐交易员（SIGLA-2105）：行必有榜单快照与 30D ROI。 */
export function decodeTraderRecommendationRows(value: unknown): readonly TraderRecommendationRow[] {
  const body = objectOf(value);
  if (!Array.isArray(body["items"])) throw new UserApiError("malformed");
  return body["items"].map((item: unknown) => {
    const row = objectOf(item);
    const user = row["user"];
    return {
      address: walletAddressOf(row["address"]).toLowerCase(),
      user: user === null ? null : decodeTraderSearchUser(user),
      leaderboardName: nullableTextOf(row["leaderboardName"]),
      monthPnl: decimalOf(row["monthPnl"]),
      monthRoi: decimalOf(row["monthRoi"]),
    };
  });
}

function decodeTraderSearchUser(value: unknown): TraderSearchRow["user"] {
  const body = objectOf(value);
  const walletAddress = body["walletAddress"];
  return {
    userId: textOf(body["userId"]),
    username: textOf(body["username"]),
    displayName: nullableTextOf(body["displayName"]),
    avatar: avatarOf(body["avatar"]),
    followerCount: countOf(body["followerCount"]),
    ...(walletAddress === undefined || walletAddress === null
      ? {}
      : { walletAddress: walletAddressOf(walletAddress) }),
  };
}

function objectOf(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new UserApiError("malformed");
  return value as Record<string, unknown>;
}

function textOf(value: unknown): string {
  if (typeof value !== "string" || value.length === 0) throw new UserApiError("malformed");
  return value;
}

/** 头像联合：上传需有 URL；未知形态（新版 server 下发）回落默认头像，不整体拒绝。 */
function avatarOf(value: unknown): UserAvatar {
  const body = objectOf(value);
  if (body["kind"] === "upload") return { kind: "upload", url: textOf(body["url"]) };
  return DEFAULT_AVATAR;
}

function nullableTextOf(value: unknown): string | null {
  if (value === null) return null;
  return textOf(value);
}

function booleanOf(value: unknown): boolean {
  if (typeof value !== "boolean") throw new UserApiError("malformed");
  return value;
}

function countOf(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0)
    throw new UserApiError("malformed");
  return value;
}

function walletAddressOf(value: unknown): string {
  const address = textOf(value);
  if (!isFullAddress(address)) throw new UserApiError("malformed");
  return address;
}

function nullableAddressOf(value: unknown): string | null {
  return value === null ? null : walletAddressOf(value).toLowerCase();
}

/** 榜单金额 / PnL 的十进制字符串；空串、指数记法等一律拒绝。 */
function decimalOf(value: unknown): string {
  const text = textOf(value);
  if (!/^-?\d+(?:\.\d+)?$/.test(text)) throw new UserApiError("malformed");
  return text;
}

function nullableDecimalOf(value: unknown): string | null {
  return value === null ? null : decimalOf(value);
}
