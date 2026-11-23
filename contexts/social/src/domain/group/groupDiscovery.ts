// 公开群发现（ADR-0284 §4 §5，SIGLA-2301）：群搜索与群目录的纯规则。
//
// 这里的函数只碰字符串与行数据：群 DO 用它算 `symbol_key`，D1 读仓储用它排序 / 判社区门槛，两壳不直接用。
// 搜索口径以 ADR-0284 §4 为准：
//   · 群名（NFKC + 小写 + 空白折叠后）整名前缀与每个词的前缀；
//   · 自动群绑定的市场符号（从群键派生：`asset:BTC` → btc，`asset:hip3:xyz:TSLA` → tsla / xyz:tsla）；
//   · 不搜简介、不搜消息正文；至少 2 个字符。
import type { GroupOrigin } from "../social.types";

/** 群搜索的最小查询长度（与交易员搜索同一个下限，ADR-0284 §4）。 */
export const GROUP_SEARCH_MIN_QUERY_LENGTH = 2;

/** 群目录「热门市场」分区的条数（ADR-0284 §5：已落地自动群按近 24 小时消息数取前 20）。 */
export const GROUP_DIRECTORY_HOT_LIMIT = 20;

/** 群目录「官方」与「社区」分区一次最多给多少条（ADR 未定条数；与热门同量级，壳滚动加载留待后续）。 */
export const GROUP_DIRECTORY_SECTION_LIMIT = 20;

/** 社区分区门槛（ADR-0284 §5）：成员 ≥ 10、建群满 24 小时、没有任何标识。 */
export const GROUP_DIRECTORY_COMMUNITY_MIN_MEMBERS = 10;
export const GROUP_DIRECTORY_COMMUNITY_MIN_AGE_MS = 24 * 60 * 60 * 1000;

/** 「近 24 小时」的窗口长度（消息数桶与目录读侧的老化判定共用）。 */
export const GROUP_ACTIVITY_WINDOW_MS = 24 * 60 * 60 * 1000;

/** 群名 / 符号的规范化：NFKC、小写、空白折叠成单个空格、去首尾空白。 */
export function normalizeGroupSearchText(raw: string): string {
  return raw.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();
}

/** 查询是否达到最小长度（按码点计，避免代理对把两个字算成一个）。 */
export function groupSearchQueryTooShort(query: string): boolean {
  return [...normalizeGroupSearchText(query)].length < GROUP_SEARCH_MIN_QUERY_LENGTH;
}

/**
 * 自动群群键 → 可搜的绑定符号（空格分隔、已规范化）。
 * `asset:BTC` → `btc`；`asset:hip3:xyz:TSLA` → `tsla xyz:tsla`；`asset:spot:<tokenId>` 与 outcome 群键派生不出
 * 用户会输入的符号（它们的群名本身就是官方显示名 / question 标题，整名搜索已覆盖）。
 */
export function groupSymbolKeyOf(groupKey: string | null): string {
  if (groupKey === null) return "";
  const symbol = autoGroupSymbolOf(groupKey);
  if (symbol === null) return "";
  const normalized = normalizeGroupSearchText(symbol);
  if (groupKey.startsWith("asset:hip3:")) {
    const dex = groupKey.slice("asset:hip3:".length).split(":")[0] ?? "";
    const prefixed = normalizeGroupSearchText(`${dex}:${symbol}`);
    return prefixed === normalized ? normalized : `${normalized} ${prefixed}`;
  }
  return normalized;
}

/** `asset:` 群键里的符号；spot tokenId / outcome 键 = null。 */
function autoGroupSymbolOf(groupKey: string): string | null {
  if (!groupKey.startsWith("asset:")) return null;
  const rest = groupKey.slice("asset:".length);
  if (rest.startsWith("spot:")) return null;
  if (rest.startsWith("hip3:")) return rest.split(":").slice(2).join(":") || null;
  return rest === "" ? null : rest;
}

/** 一行群目录里参与排序 / 门槛判定的信号。 */
export interface GroupDiscoveryRow {
  readonly groupId: string;
  readonly name: string;
  readonly origin: GroupOrigin;
  readonly official: boolean;
  readonly scam: boolean;
  readonly impersonation: boolean;
  readonly memberCount: number;
  readonly messages24h: number;
  readonly createdAt: string;
  readonly lastActiveAt: string;
  readonly groupKey: string | null;
  readonly joined: boolean;
}

export interface GroupSearchCandidate extends GroupDiscoveryRow {
  readonly nameKey: string;
  readonly symbolKey: string;
}

/**
 * 搜索范围（ADR-0284 §4）：已落地、公开、活着、没有 scam / impersonation 标识。
 * D1 查询已经过滤；这里再守一次，避免仓储或运维改口径时把带标识的群漏出去。
 */
export function groupDiscoverable(row: {
  readonly scam: boolean;
  readonly impersonation: boolean;
}): boolean {
  return !row.scam && !row.impersonation;
}

/** 群名或绑定符号的整名 / 逐词前缀是否命中（`query` 已规范化）。 */
export function groupSearchMatches(
  row: Pick<GroupSearchCandidate, "nameKey" | "symbolKey">,
  query: string,
): boolean {
  const needle = normalizeGroupSearchText(query);
  if (needle === "") return false;
  return [row.nameKey, row.symbolKey].some((key) =>
    key.split(" ").some((token) => token !== "" && token.startsWith(needle)),
  );
}

/** 名称或绑定符号与查询完全相等（排序第一档）。 */
export function groupSearchExact(
  row: Pick<GroupSearchCandidate, "nameKey" | "symbolKey">,
  query: string,
) {
  const needle = normalizeGroupSearchText(query);
  return [row.nameKey, row.symbolKey].some((key) =>
    key.split(" ").some((token) => token === needle),
  );
}

/**
 * 搜索结果排序（ADR-0284 §4）：完全相等 → official → 近 24 小时消息数 → 成员数；
 * 最后按群名与 groupId 兜稳定序，避免同分时顺序随查询计划抖动。
 */
export function compareGroupSearchRows(
  left: GroupSearchCandidate,
  right: GroupSearchCandidate,
  query: string,
): number {
  // 完全相等排最前：exact = 0，其余 1，升序。
  const leftExact = groupSearchExact(left, query) ? 0 : 1;
  const rightExact = groupSearchExact(right, query) ? 0 : 1;
  if (leftExact !== rightExact) return leftExact - rightExact;
  const official = Number(right.official) - Number(left.official);
  if (official !== 0) return official;
  if (right.messages24h !== left.messages24h) return right.messages24h - left.messages24h;
  if (right.memberCount !== left.memberCount) return right.memberCount - left.memberCount;
  return left.groupId.localeCompare(right.groupId);
}

/**
 * 读侧的老化：`messages_24h` 是「最近一次 60 秒投影」时的快照。群超过 24 小时没动静时，
 * 那个数已经不属于「近 24 小时」，按 0 参与排序（比等下一次投影更早纠正）。
 */
export function liveMessages24h(
  row: Pick<GroupDiscoveryRow, "messages24h" | "lastActiveAt">,
  nowMs: number,
): number {
  const lastActive = Date.parse(row.lastActiveAt);
  if (!Number.isFinite(lastActive)) return row.messages24h;
  return nowMs - lastActive >= GROUP_ACTIVITY_WINDOW_MS ? 0 : row.messages24h;
}

/** 社区分区门槛（ADR-0284 §5）：成员 ≥ 10、建群满 24 小时、没有任何标识、用户自建。 */
export function communityDirectoryEligible(
  row: Pick<
    GroupDiscoveryRow,
    "origin" | "official" | "scam" | "impersonation" | "memberCount" | "createdAt"
  >,
  nowMs: number,
): boolean {
  if (row.origin !== "user") return false;
  if (row.official || row.scam || row.impersonation) return false;
  if (row.memberCount < GROUP_DIRECTORY_COMMUNITY_MIN_MEMBERS) return false;
  const createdAt = Date.parse(row.createdAt);
  return Number.isFinite(createdAt) && nowMs - createdAt >= GROUP_DIRECTORY_COMMUNITY_MIN_AGE_MS;
}
