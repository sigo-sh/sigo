import { isProtectedIdentityName } from "../../domain/protectedNames";
import type {
  ProfileUpdate,
  PublicUserProfile,
  TraderSearchUser,
  UserProfile,
} from "../../domain/user.types";
import { UserError } from "../../domain/userError";
import type { UserRepository } from "../../domain/userRepository";
import {
  isReservedUsername,
  normalizeBio,
  normalizeUsername,
  publicUserProfile,
  validateDisplayName,
} from "../../domain/userRules";

/** 运营账号（`badge = official`，ADR-0283 §6）：不受保护词限制（ADR-0282 §7）。 */
async function isOperatorAccount(repo: UserRepository, userId: string): Promise<boolean> {
  const [card] = await repo.findUserCards([userId]);
  return card?.badge === "official";
}

export async function getUserProfile(repo: UserRepository, userId: string): Promise<UserProfile> {
  const user = await repo.findUser(userId);
  if (!user) throw new UserError("USER_NOT_FOUND");
  return user;
}

export async function updateUserProfile(
  repo: UserRepository,
  userId: string,
  update: ProfileUpdate,
  now: number,
) {
  if (update.displayName !== undefined) {
    validateDisplayName(update.displayName);
    // 显示名同样是冒充入口（ADR-0282 §7）：运营账号豁免。
    if (
      update.displayName !== null &&
      isProtectedIdentityName(update.displayName) &&
      !(await isOperatorAccount(repo, userId))
    )
      throw new UserError("VALIDATION_ERROR");
  }
  const normalized =
    update.bio === undefined ? update : { ...update, bio: normalizeBio(update.bio) };
  await repo.updateProfile(userId, normalized, new Date(now).toISOString());
  return getUserProfile(repo, userId);
}

export async function setUsername(
  repo: UserRepository,
  userId: string,
  value: string,
  now: number,
) {
  const username = normalizeUsername(value);
  const current = await getUserProfile(repo, userId);
  if (current.username === username) return current;
  if (
    current.usernameChangeAvailableAt &&
    current.usernameChangeAvailableAt > new Date(now).toISOString()
  )
    throw new UserError("USERNAME_COOLDOWN", current.usernameChangeAvailableAt);
  if (isReservedUsername(username)) throw new UserError("USERNAME_UNAVAILABLE");
  if (isProtectedIdentityName(username) && !(await isOperatorAccount(repo, userId)))
    throw new UserError("USERNAME_UNAVAILABLE");
  await repo.claimUsername(userId, username, now);
  return getUserProfile(repo, userId);
}

export async function usernameAvailability(
  repo: UserRepository,
  userId: string,
  value: string,
  now: number,
) {
  const username = normalizeUsername(value);
  const claim = await repo.findUsername(username);
  const protectedName =
    isProtectedIdentityName(username) && !(await isOperatorAccount(repo, userId));
  const available =
    !isReservedUsername(username) &&
    !protectedName &&
    (claim === null ||
      claim.userId === userId ||
      (claim.heldUntil !== null && claim.heldUntil <= new Date(now).toISOString()));
  return { username, available };
}

export async function getUserByUsername(repo: UserRepository, value: string) {
  const claim = await repo.findUsername(normalizeUsername(value));
  if (!claim || claim.heldUntil !== null) throw new UserError("USER_NOT_FOUND");
  return publicUserProfile(await getUserProfile(repo, claim.userId));
}

/**
 * 交易员搜索里的 Sigla 用户（ADR-0251）：用户名 / 公开昵称前缀匹配，至少 2 个字符。
 * 只在「可被发现 + 已命名 + 未注销」的集合里搜（D1 查询负责），地址仅随公开交易表现返回。
 */
export interface TraderSearchCandidate {
  readonly user: TraderSearchUser;
  /** 内部去重用：即使交易表现未公开也在；绝不进 wire。 */
  readonly address: string;
}

export async function searchUsersByName(
  repo: UserRepository,
  value: string,
  limit: number,
): Promise<readonly TraderSearchCandidate[]> {
  const query = value.trim().toLowerCase();
  const records = await repo.searchUsers(query, limit);
  return records.map((record) => ({
    user: {
      userId: record.userId,
      username: record.username,
      displayName: record.displayName,
      avatar: record.avatar,
      followerCount: record.followerCount,
      ...(record.showTradingStats ? { walletAddress: record.walletAddress.toLowerCase() } : {}),
    },
    address: record.walletAddress.toLowerCase(),
  }));
}

/** 交易员搜索的隐私过滤：这批榜单地址里哪些属于 `discoverable = 0` 的已命名用户。 */
export async function findIndiscoverableAddresses(
  repo: UserRepository,
  addresses: readonly string[],
): Promise<ReadonlySet<string>> {
  const normalized = [...new Set(addresses.map((address) => address.toLowerCase()))];
  return repo.findIndiscoverableAddresses(normalized);
}

/**
 * 推荐接口的地址批量反查（SIGLA-2105）：一次查询同时给出
 *   · `users` = 公开交易表现的 Sigla 身份（叠到榜单行上）；
 *   · `hidden` = `discoverable = 0` 的已命名用户（推荐里整行不出）。
 * 两个集合都只在 users 内部按隐私规则计算，调用方不复制规则。
 */
export interface TraderAddressLookup {
  readonly users: ReadonlyMap<string, TraderSearchUser>;
  readonly hidden: ReadonlySet<string>;
}

export async function findTraderAddressLookup(
  repo: UserRepository,
  addresses: readonly string[],
): Promise<TraderAddressLookup> {
  const normalized = [...new Set(addresses.map((address) => address.toLowerCase()))];
  const records = await repo.findTraderRecordsByAddresses(normalized);
  const users = new Map<string, TraderSearchUser>();
  const hidden = new Set<string>();
  for (const record of records) {
    const address = record.walletAddress.toLowerCase();
    if (!record.discoverable) hidden.add(address);
    if (!record.showTradingStats) continue;
    users.set(address, {
      userId: record.userId,
      username: record.username,
      displayName: record.displayName,
      avatar: record.avatar,
      followerCount: record.followerCount,
      walletAddress: address,
    });
  }
  return { users, hidden };
}

export async function getPublicUserProfile(repo: UserRepository, userId: string) {
  const user = await getUserProfile(repo, userId);
  // 运营账号徽章（ADR-0283 §6，SIGLA-2312）：公开主页 / 私信头 / 群消息头都从这一份资料取。
  const [card] = await repo.findUserCards([user.userId]);
  return {
    ...publicUserProfile(user),
    ...(card === undefined ? {} : { badge: card.badge }),
  };
}

/**
 * 地址身份反查（ADR-0251 决策 2）：只有「已命名 + 未注销 + 公开交易表现」的地址才返回身份；
 * 其余情况一律 `null`，与「不是 Sigla 用户」逐字节相同，不能反推地址是否属于 Sigla 用户。
 */
export async function getUserByWalletAddress(
  repo: UserRepository,
  walletAddress: string,
): Promise<PublicUserProfile | null> {
  const user = await repo.findUserByWalletAddress(walletAddress.toLowerCase());
  if (user === null || user.username === null || !user.showTradingStats) return null;
  return publicUserProfile(user);
}

/** 地址直达卡的 Sigla 身份：与地址反查同一套隐私规则，映射成搜索行要的形状。 */
export async function getTraderSearchUserByAddress(
  repo: UserRepository,
  walletAddress: string,
): Promise<TraderSearchUser | null> {
  const user = await getUserByWalletAddress(repo, walletAddress);
  if (user === null || user.walletAddress === undefined) return null;
  return {
    userId: user.userId,
    username: user.username,
    displayName: user.displayName,
    avatar: user.avatar,
    followerCount: user.followerCount,
    walletAddress: user.walletAddress.toLowerCase(),
  };
}
