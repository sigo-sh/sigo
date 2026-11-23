// 公开群发现用例（ADR-0284 §4 §5，SIGLA-2301）：群搜索 + 群目录。读的是 D1 的 `group_directory` 投影，
// 规则（范围 / 排序 / 社区门槛 / 读侧老化）全部在 `domain/group/groupDiscovery`；仓储只做 SQL 取数。
import {
  communityDirectoryEligible,
  compareGroupSearchRows,
  GROUP_DIRECTORY_HOT_LIMIT,
  GROUP_DIRECTORY_SECTION_LIMIT,
  GROUP_SEARCH_MIN_QUERY_LENGTH,
  groupSearchMatches,
  groupSearchQueryTooShort,
  liveMessages24h,
  normalizeGroupSearchText,
  type GroupDiscoveryRow,
  type GroupSearchCandidate,
} from "../../domain/group/groupDiscovery";
import type { GroupOrigin } from "../../domain/social.types";
import type {
  GroupDirectoryResponse,
  GroupDiscoveryEntry,
  GroupSearchResponse,
} from "../../domain/value-objects/groupProtocol";

/** server 一次最多回多少条搜索命中；两壳的 Groups 分组只露 3 条，See all 进目录页看完整 20 条。 */
export const GROUP_SEARCH_LIMIT = 20;

/** 排序需要的候选池：SQL 先按粗信号取一批，领域层再按精确规则排序切片。 */
const SEARCH_CANDIDATE_LIMIT = 100;
const DIRECTORY_CANDIDATE_LIMIT = 100;

export class GroupDiscoveryError extends Error {
  readonly code: "VALIDATION_ERROR";

  constructor(code: "VALIDATION_ERROR") {
    super(code);
    this.name = "GroupDiscoveryError";
    this.code = code;
  }
}

export interface GroupDiscoveryRepository {
  search(input: {
    readonly query: string;
    readonly viewerId: string | null;
    readonly limit: number;
  }): Promise<readonly GroupSearchCandidate[]>;
  directoryByOrigin(input: {
    readonly viewerId: string | null;
    readonly origins: readonly GroupOrigin[];
    readonly limit: number;
  }): Promise<readonly GroupSearchCandidate[]>;
}

export interface GroupDiscoveryDependencies {
  readonly repository: GroupDiscoveryRepository;
}

function entryOf(row: GroupDiscoveryRow, nowMs: number): GroupDiscoveryEntry {
  return {
    groupId: row.groupId,
    name: row.name,
    origin: row.origin,
    official: row.official,
    memberCount: row.memberCount,
    messages24h: liveMessages24h(row, nowMs),
    lastActiveAt: row.lastActiveAt,
    joined: row.joined,
    groupKey: row.groupKey,
  };
}

/**
 * 群搜索（ADR-0284 §4）：只搜已落地、公开、活着、没有 scam / impersonation 标识的群；
 * 排序 = 完全相等 → official → 近 24 小时消息数 → 成员数。查询少于 2 个字符不搜（VALIDATION_ERROR）。
 */
export async function searchGroups(
  deps: GroupDiscoveryDependencies,
  input: { readonly query: string; readonly viewerId: string | null; readonly nowMs: number },
): Promise<GroupSearchResponse> {
  if (groupSearchQueryTooShort(input.query)) throw new GroupDiscoveryError("VALIDATION_ERROR");
  const query = normalizeGroupSearchText(input.query);
  if ([...query].length < GROUP_SEARCH_MIN_QUERY_LENGTH)
    throw new GroupDiscoveryError("VALIDATION_ERROR");
  const candidates = await deps.repository.search({
    query,
    viewerId: input.viewerId,
    limit: SEARCH_CANDIDATE_LIMIT,
  });
  const items = candidates
    .filter((row) => groupSearchMatches(row, query))
    .map((row) => ({ ...row, messages24h: liveMessages24h(row, input.nowMs) }))
    .sort((left, right) => compareGroupSearchRows(left, right, query))
    .slice(0, GROUP_SEARCH_LIMIT)
    .map((row) => entryOf(row, input.nowMs));
  return { items };
}

function newestFirst(
  rows: readonly GroupDiscoveryRow[],
  nowMs: number,
): readonly GroupDiscoveryRow[] {
  return [...rows].sort((left, right) => {
    const live = liveMessages24h(right, nowMs) - liveMessages24h(left, nowMs);
    if (live !== 0) return live;
    if (right.memberCount !== left.memberCount) return right.memberCount - left.memberCount;
    return left.groupId.localeCompare(right.groupId);
  });
}

/**
 * 群目录（ADR-0284 §5）：官方（带 official 的非自动群）、热门市场（已落地自动群前 20）、社区（成员 ≥ 10、
 * 满 24 小时、无标识的用户自建群）。「我的市场」由客户端拿自选 / 持仓调批量市场群接口，不在这里。
 */
export async function readGroupDirectory(
  deps: GroupDiscoveryDependencies,
  input: { readonly viewerId: string | null; readonly nowMs: number },
): Promise<GroupDirectoryResponse> {
  const [userGroups, autoGroups] = await Promise.all([
    deps.repository.directoryByOrigin({
      viewerId: input.viewerId,
      origins: ["user"],
      limit: DIRECTORY_CANDIDATE_LIMIT,
    }),
    deps.repository.directoryByOrigin({
      viewerId: input.viewerId,
      origins: ["asset", "outcome"],
      limit: DIRECTORY_CANDIDATE_LIMIT,
    }),
  ]);
  const official = newestFirst(
    userGroups.filter((row) => row.official),
    input.nowMs,
  )
    .slice(0, GROUP_DIRECTORY_SECTION_LIMIT)
    .map((row) => entryOf(row, input.nowMs));
  const hot = newestFirst(autoGroups, input.nowMs)
    .slice(0, GROUP_DIRECTORY_HOT_LIMIT)
    .map((row) => entryOf(row, input.nowMs));
  const community = newestFirst(
    userGroups.filter((row) => communityDirectoryEligible(row, input.nowMs)),
    input.nowMs,
  )
    .slice(0, GROUP_DIRECTORY_SECTION_LIMIT)
    .map((row) => entryOf(row, input.nowMs));
  return { official, hot, community };
}
