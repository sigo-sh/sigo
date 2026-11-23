// 搜索空态的 Traders 头像条 / 人行投影（SIGLA-2105 / SIGLA-2107 / ADR-0251）：
// 收藏的交易员在最前（★），然后是我关注的人，最近看过在后；同一个人只出现一次。
// 关注 = Sigla 用户（按 userId）；收藏交易员与最近看过可能只有匿名地址（按 address）。
// 纯函数，两壳共用；渲染归各壳。
import { isFullAddress, type RecentTrader } from "@sigla/unified-search";

import { isTraderFavoriteKey } from "../favorites/favorites.types";
import type { FollowItem, UserAvatar } from "../user.types";
import { DEFAULT_AVATAR } from "../userRules";

export interface TraderStripEntry {
  /** 列表键：`user:<id>` / `address:<0x…>`。 */
  readonly key: string;
  readonly userId: string | null;
  readonly address: string | null;
  readonly label: string;
  readonly avatar: UserAvatar;
  /** Sigla 用户名（有身份时），壳用来拼 `@handle` 副行。 */
  readonly username: string | null;
  /** 收藏交易员（对方不可见，跨设备同步）；头像条上带 ★ 角标。 */
  readonly watched: boolean;
  /** 这一条从哪来：收藏 / 关注 / 最近看过（壳按需做注记）。 */
  readonly source: "watched" | "following" | "recent";
}

/**
 * @param following 我关注的 Sigla 用户
 * @param recents 最近看过（本机）
 * @param watched 收藏的交易员地址（小写完整 0x）
 */
export function composeTraderStrip(
  following: readonly FollowItem[],
  recents: readonly RecentTrader[],
  watched: readonly string[] = [],
): readonly TraderStripEntry[] {
  const seenUserIds = new Set<string>();
  const seenAddresses = new Set<string>();
  const entries: TraderStripEntry[] = [];

  // 收藏交易员最前：只有地址，没有可关注的身份；标签尽量沿用最近看过的名字。
  for (const address of watched) {
    if (!isTraderFavoriteKey(address) || seenAddresses.has(address)) continue;
    const recent = recents.find((item) => item.address === address);
    seenAddresses.add(address);
    entries.push({
      key: `address:${address}`,
      userId: null,
      address,
      ...labelAndAvatarOf(address, recent),
      username: recent?.username ?? null,
      watched: true,
      source: "watched",
    });
  }

  for (const item of following) {
    const { user } = item;
    if (seenUserIds.has(user.userId)) continue;
    seenUserIds.add(user.userId);
    entries.push({
      key: `user:${user.userId}`,
      userId: user.userId,
      address: null,
      label: user.displayName ?? user.username,
      avatar: user.avatar,
      username: user.username,
      watched: false,
      source: "following",
    });
  }

  for (const recent of recents) {
    const userId = recent.userId;
    if (userId !== null && seenUserIds.has(userId)) continue;
    const address = recent.address;
    if (address !== null && seenAddresses.has(address)) continue;
    if (userId !== null) seenUserIds.add(userId);
    if (address !== null) seenAddresses.add(address);
    entries.push({
      key: userId !== null ? `user:${userId}` : `address:${address ?? ""}`,
      userId,
      address,
      ...labelAndAvatarOf(address, recent),
      username: recent?.username ?? null,
      watched: false,
      source: "recent",
    });
  }

  return entries;
}

/** 匿名地址的展示名优先取最近看过的已知名字，最后回落短地址；头像沿用最近看过的（无则默认）。 */
function labelAndAvatarOf(
  address: string | null,
  recent: RecentTrader | undefined,
): { readonly label: string; readonly avatar: UserAvatar } {
  return {
    label:
      recent?.displayName ??
      recent?.username ??
      recent?.leaderboardName ??
      shortTraderAddress(address),
    avatar: recent?.avatar ?? DEFAULT_AVATAR,
  };
}

/** 完整 0x 地址才缩写；半截输入原样返回空串（不把片段当地址）。 */
export function shortTraderAddress(address: string | null | undefined): string {
  if (address === null || address === undefined) return "";
  if (!isFullAddress(address)) return "";
  const normalized = `0x${address.slice(2)}`;
  return `${normalized.slice(0, 6)}…${normalized.slice(-4)}`;
}

/** 交易员行的头像：没有 Sigla 资料（或资料无头像）时回落默认头像。 */
export function traderAvatarOf(avatar: UserAvatar | null | undefined): UserAvatar {
  return avatar ?? DEFAULT_AVATAR;
}
