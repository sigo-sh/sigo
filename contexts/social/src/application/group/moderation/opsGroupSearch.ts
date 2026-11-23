// 运营台群查询（ADR-0283 §5、ADR-0280 §1 §4 §5、ADR-0279 §4，SIGLA-2345）：三种查法分开选，只做精确匹配。
//  * id：群目录 → 墓碑（已删除的群仍能查到，只读）；
//  * key：同一群键的历代群 + 墓碑；没有活着的群、而群键此刻有可交易市场 = 虚群一行；
//  * market：市场引用或币名 → 候选市场 → 按「持久绑定优先，其次现算解析」归群，同一群被多个市场命中合并成一行。
// 虚群（有资格、没人加入过的自动群）没有 groupId 也没有群 DO（ADR-0279 §4），资料由群键与 HL 元数据现算。
import {
  groupKeyVirtualProfile,
  groupMarketLabelOf,
  groupMarketRefsMatching,
  parseGroupMarketRef,
  resolveMarketGroup,
  type GroupMarketUniverse,
} from "../../../domain/group/groupMarketBinding";
import {
  groupOpsLifecycleOf,
  type GroupOpsLifecycle,
  type GroupOpsSearchBy,
  type GroupOpsSearchRow,
} from "../../../domain/group/moderation/groupOps";
import type { GroupOrigin, GroupVisibility } from "../../../domain/social.types";
import { GROUP_SYSTEM_SENDER_ID } from "../../../domain/value-objects/groupProtocol";
import type { OpsGroupReader, OpsGroupTombstone } from "../../../infrastructure/d1/d1OpsGroups";
import type { AutoGroupRegistry } from "../marketGroupEntry";

/** 群查询结果的一行（运营台 Groups 表）。 */
export interface OpsGroupListRow {
  /** 虚群没有 groupId。 */
  readonly groupId: string | null;
  readonly groupKey: string | null;
  readonly name: string;
  readonly origin: GroupOrigin;
  readonly visibility: GroupVisibility;
  /** 运营建的官方群（origin = user + owner = Sigla 系统身份）。 */
  readonly officialGroup: boolean;
  readonly official: boolean;
  readonly scam: boolean;
  readonly impersonation: boolean;
  readonly lifecycle: GroupOpsLifecycle;
  readonly takenDown: boolean;
  readonly memberCount: number;
  readonly messages24h: number;
  /** 市场查法命中的市场（其余查法为空）。 */
  readonly matchedMarkets: readonly { readonly ref: string; readonly label: string }[];
}

export interface OpsGroupSearchDependencies {
  readonly reader: Pick<OpsGroupReader, "find" | "findByKey" | "tombstone" | "tombstonesByKey">;
  readonly registry: Pick<AutoGroupRegistry, "activeBinding" | "groupIdOf">;
  /** HL 市场快照；读失败由调用方决定（市场查法 503，其余查法不出虚群）。 */
  readonly universe: () => Promise<GroupMarketUniverse>;
}

function rowOfDirectory(
  row: GroupOpsSearchRow,
  matchedMarkets: OpsGroupListRow["matchedMarkets"] = [],
): OpsGroupListRow {
  return {
    groupId: row.groupId,
    groupKey: row.groupKey,
    name: row.name,
    origin: row.origin,
    visibility: row.visibility,
    officialGroup: row.origin === "user" && row.ownerId === GROUP_SYSTEM_SENDER_ID,
    official: row.official,
    scam: row.scam,
    impersonation: row.impersonation,
    lifecycle: groupOpsLifecycleOf({ groupId: row.groupId, archivedAt: row.archivedAt }),
    takenDown: row.bannedAt !== null,
    memberCount: row.memberCount,
    messages24h: row.messages24h,
    matchedMarkets,
  };
}

function rowOfTombstone(row: OpsGroupTombstone): OpsGroupListRow {
  return {
    groupId: row.groupId,
    groupKey: row.groupKey,
    name: row.name,
    origin: row.origin,
    visibility: row.visibility,
    officialGroup: row.origin === "user" && row.ownerId === GROUP_SYSTEM_SENDER_ID,
    official: row.official,
    scam: row.scam,
    impersonation: row.impersonation,
    lifecycle: "deleted",
    takenDown: row.bannedAt !== null,
    memberCount: 0,
    messages24h: 0,
    matchedMarkets: [],
  };
}

function virtualRow(
  input: {
    readonly groupKey: string;
    readonly name: string;
    readonly origin: "asset" | "outcome";
    readonly official: boolean;
  },
  matchedMarkets: OpsGroupListRow["matchedMarkets"],
): OpsGroupListRow {
  return {
    groupId: null,
    groupKey: input.groupKey,
    name: input.name,
    origin: input.origin,
    visibility: "public",
    officialGroup: false,
    official: input.official,
    scam: false,
    impersonation: false,
    lifecycle: "virtual",
    takenDown: false,
    memberCount: 0,
    messages24h: 0,
    matchedMarkets,
  };
}

async function byId(deps: OpsGroupSearchDependencies, groupId: string) {
  const row = await deps.reader.find(groupId);
  if (row !== null) return [rowOfDirectory(row)];
  const tombstone = await deps.reader.tombstone(groupId);
  return tombstone === null ? [] : [rowOfTombstone(tombstone)];
}

async function byKey(deps: OpsGroupSearchDependencies, groupKey: string) {
  const [rows, tombstones] = await Promise.all([
    deps.reader.findByKey(groupKey),
    deps.reader.tombstonesByKey(groupKey),
  ]);
  const out = [...rows.map((row) => rowOfDirectory(row)), ...tombstones.map(rowOfTombstone)];
  // 没有活着的群才可能是虚群（归档的旧代际不挡：同一群键可以落地新群，ADR-0280 §5）。
  if (out.some((row) => row.lifecycle === "active")) return out;
  if ((await deps.registry.groupIdOf(groupKey)) !== null) return out;
  try {
    const universe = await deps.universe();
    const profile = groupKeyVirtualProfile(groupKey, universe);
    if (profile !== null)
      out.unshift(
        virtualRow(
          profile,
          profile.markets.map((ref) => ({ ref, label: groupMarketLabelOf(ref, universe) })),
        ),
      );
  } catch {
    // HL 读不到：只给已落地的群，不猜虚群。
  }
  return out;
}

async function byMarket(deps: OpsGroupSearchDependencies, query: string) {
  const universe = await deps.universe();
  const refs = groupMarketRefsMatching(query, universe);
  // 群键 → { 命中的市场, 现算资料 }：同一群被多个市场命中合并成一行（保持首次命中的顺序）。
  const byGroupKey = new Map<
    string,
    {
      markets: { ref: string; label: string }[];
      resolved: ReturnType<typeof resolveMarketGroup>;
    }
  >();
  for (const ref of refs) {
    const parsed = parseGroupMarketRef(ref);
    if (parsed === null) continue;
    const bound = await deps.registry.activeBinding(ref);
    const resolved = resolveMarketGroup(parsed, universe, bound);
    const groupKey = bound ?? resolved?.groupKey ?? null;
    if (groupKey === null) continue;
    const entry = byGroupKey.get(groupKey) ?? { markets: [], resolved };
    entry.markets.push({ ref, label: groupMarketLabelOf(ref, universe) });
    byGroupKey.set(groupKey, entry);
  }
  const out: OpsGroupListRow[] = [];
  for (const [groupKey, entry] of byGroupKey) {
    const groupId = await deps.registry.groupIdOf(groupKey);
    const row = groupId === null ? null : await deps.reader.find(groupId);
    if (row !== null) out.push(rowOfDirectory(row, entry.markets));
    else if (entry.resolved !== null) out.push(virtualRow(entry.resolved, entry.markets));
  }
  return out;
}

/** 群查询：三种查法各自精确匹配；无结果 = 空数组。 */
export async function searchOpsGroups(
  deps: OpsGroupSearchDependencies,
  by: GroupOpsSearchBy,
  query: string,
): Promise<readonly OpsGroupListRow[]> {
  const trimmed = query.trim();
  if (trimmed === "") return [];
  if (by === "id") return byId(deps, trimmed);
  if (by === "key") return byKey(deps, trimmed);
  return byMarket(deps, trimmed);
}
