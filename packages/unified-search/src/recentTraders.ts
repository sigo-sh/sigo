// 「最近看过」的纯逻辑（SIGLA-2105）：本机存储、最多 10 条、按 userId 或地址去重、最近在前。
// 不同步到 server；两壳各自把这份数据落到本机存储（mobile `expo-sqlite/kv-store`、web `localStorage`），
// 存储与 hook 在各自的 platform 层，这里只留可测的合并与解析。
/** 头像的结构形状（与 `@sigla/users` 的 `UserAvatar` 同形）：搜索包不依赖 context 包。 */
export type RecentTraderAvatar =
  | { readonly kind: "preset"; readonly id: "default" }
  | { readonly kind: "upload"; readonly url: string };

/** 一条最近看过的交易员快照：有 Sigla 身份时带 userId / 用户名 / 头像，匿名地址只有 address。 */
export interface RecentTrader {
  readonly userId: string | null;
  /** 小写完整 0x 地址。 */
  readonly address: string | null;
  readonly username: string | null;
  readonly displayName: string | null;
  /** 匿名地址在 Leaderboard 上的展示名（公开数据），仅用于本机头像条标签。 */
  readonly leaderboardName: string | null;
  readonly avatar: RecentTraderAvatar | null;
}

export const RECENT_TRADERS_LIMIT = 10;

/** 同一个人可能先以匿名地址被看过、后以 Sigla 用户被看过：两条键任一相同即视为同一条并升级身份。 */
export function mergeRecentTrader(
  current: readonly RecentTrader[],
  entry: RecentTrader,
  limit = RECENT_TRADERS_LIMIT,
): readonly RecentTrader[] {
  const normalized = normalizeRecentTrader(entry);
  const index = current.findIndex((existing) => sameTrader(existing, normalized));
  if (index === -1) return [normalized, ...current].slice(0, limit);
  const previous = current[index];
  if (previous === undefined) return [normalized, ...current].slice(0, limit);
  const merged = mergeFields(previous, normalized);
  return [merged, ...current.filter((_, position) => position !== index)].slice(0, limit);
}

/** 存储里的 JSON 可能是旧版本 / 手改过的：逐条校验，坏条目丢掉而不是整份清空。 */
export function parseRecentTraders(raw: string | null): readonly RecentTrader[] {
  if (raw === null) return [];
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  const entries: RecentTrader[] = [];
  for (const item of value) {
    const entry = recentTraderOf(item);
    if (entry !== null) entries.push(entry);
    if (entries.length >= RECENT_TRADERS_LIMIT) break;
  }
  return entries;
}

function normalizeRecentTrader(entry: RecentTrader): RecentTrader {
  return {
    ...entry,
    address: entry.address === null ? null : entry.address.toLowerCase(),
  };
}

function sameTrader(left: RecentTrader, right: RecentTrader): boolean {
  return (
    (left.userId !== null && left.userId === right.userId) ||
    (left.address !== null && left.address === right.address)
  );
}

/** 新快照优先；新快照缺的字段（例如匿名 → 公开的中间态）沿用旧值，避免把身份降级。 */
function mergeFields(previous: RecentTrader, next: RecentTrader): RecentTrader {
  return {
    userId: next.userId ?? previous.userId,
    address: next.address ?? previous.address,
    username: next.username ?? previous.username,
    displayName: next.displayName ?? previous.displayName,
    leaderboardName: next.leaderboardName ?? previous.leaderboardName,
    avatar: next.avatar ?? previous.avatar,
  };
}

function recentTraderOf(value: unknown): RecentTrader | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const userId = nullableString(record["userId"]);
  const address = nullableAddress(record["address"]);
  if (userId === null && address === null) return null;
  const avatar = avatarOf(record["avatar"]);
  return {
    userId,
    address,
    username: nullableString(record["username"]),
    displayName: nullableString(record["displayName"]),
    leaderboardName: nullableString(record["leaderboardName"]),
    avatar,
  };
}

function nullableString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function nullableAddress(value: unknown): string | null {
  return typeof value === "string" && /^0x[0-9a-fA-F]{40}$/.test(value)
    ? value.toLowerCase()
    : null;
}

function avatarOf(value: unknown): RecentTraderAvatar | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (record["kind"] === "upload" && typeof record["url"] === "string")
    return { kind: "upload", url: record["url"] };
  if (record["kind"] === "preset") return { kind: "preset", id: "default" };
  return null;
}
