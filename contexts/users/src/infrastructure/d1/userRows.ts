import type { AvatarKind, UserProfile } from "../../domain/user.types";
import type { FollowCounts } from "../../domain/userRepository";
import { userAvatarOf, USERNAME_COOLDOWN_MS } from "../../domain/userRules";

export interface UserRow {
  user_id: string;
  wallet_address: string;
  display_name: string | null;
  bio: string | null;
  show_trading_stats: number;
  discoverable: number;
  avatar_kind: AvatarKind;
  avatar_key: string;
  created_at: string;
  username: string | null;
  acquired_at: string | null;
}

/** 关注计数（权威在 SOCIAL_DB `user_social_counters`，SIGLA-1933）；查不到 = 0。 */
export type RowFollowCounts = FollowCounts | undefined;

export const USER_PROJECTION = `SELECT u.user_id,u.wallet_address,u.display_name,u.bio,u.avatar_kind,u.avatar_key,u.created_at,
  COALESCE((SELECT show_trading_stats FROM user_settings WHERE user_id=u.user_id),1) AS show_trading_stats,
  COALESCE((SELECT discoverable FROM user_settings WHERE user_id=u.user_id),1) AS discoverable,
  n.username,n.acquired_at`;
export const USER_JOIN =
  "LEFT JOIN username_registry n ON n.user_id=u.user_id AND n.held_until IS NULL";

export function profileFromRow(
  row: UserRow,
  avatarUrlOf: (key: string) => string,
  counts: RowFollowCounts,
): UserProfile {
  return {
    userId: row.user_id,
    walletAddress: row.wallet_address,
    displayName: row.display_name,
    bio: row.bio,
    showTradingStats: row.show_trading_stats === 1,
    discoverable: row.discoverable === 1,
    avatar: userAvatarOf(row.avatar_kind, row.avatar_key, avatarUrlOf),
    createdAt: row.created_at,
    username: row.username,
    usernameChangeAvailableAt:
      row.acquired_at === null
        ? null
        : new Date(Date.parse(row.acquired_at) + USERNAME_COOLDOWN_MS).toISOString(),
    followerCount: counts?.followers ?? 0,
    followingCount: counts?.following ?? 0,
  };
}
