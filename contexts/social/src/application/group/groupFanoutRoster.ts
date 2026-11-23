// 群 DO 的分片名册（ADR-0279 §2，SIGLA-2291）：只在内存里，记各分片最近一次汇报的连接数与领票后尚未汇报的「待连接」。
// 由此算分片数 K、给新连接分片、决定广播发给哪些分片、汇总在线数。
//
// 不落库：分片每 5 秒汇报一次，群 DO 重启后一个节拍内名册就复原；期间漏推的批次由客户端按序号缺口 HTTP 补拉。
import {
  assignGroupFanoutShard,
  GROUP_FANOUT_MAX_SHARDS,
  GROUP_FANOUT_REPORT_INTERVAL_MS,
  GROUP_FANOUT_SHARD_CAPACITY,
  groupFanoutShardCount,
} from "../../domain/group/groupFanout";
import { GROUP_TICKET_TTL_MS } from "../../infrastructure/ticket/groupTicket";

/** 连续 3 个节拍没汇报的分片视为已空（分片 DO 被驱逐 / 部署重启）。 */
const REPORT_STALE_MS = 3 * GROUP_FANOUT_REPORT_INTERVAL_MS;
/** 领了票却没连上的待连接：票据过期再加一个节拍后作废。 */
const PENDING_STALE_MS = GROUP_TICKET_TTL_MS + 2 * GROUP_FANOUT_REPORT_INTERVAL_MS;
/**
 * 汇报只抹掉「领票早于汇报这么久」的待连接：刚领票、还没连上的不能被一次汇报（尤其是空分片报 0）抹掉，
 * 否则该分片在下个节拍前不算活跃、广播漏发。短暂重复计数只影响负载估计，无害。
 */
const PENDING_CONNECT_GRACE_MS = 2_000;

export interface GroupShardConnections {
  readonly members: number;
  readonly viewers: number;
}

export interface GroupFanoutRoster {
  /** 领票：按「在线 + 这一条」算 K，分到最空的分片，并记一条待连接。 */
  admit(nowMs: number): number;
  /** 分片汇报（覆盖该分片的待连接计数）。 */
  report(shard: number, connections: GroupShardConnections, nowMs: number): void;
  /** 当前有连接（或有待连接）的分片，升序。广播只发给它们。 */
  activeShards(nowMs: number): number[];
  /** 在线数 = 新鲜汇报之和（不含还没连上的待连接）。 */
  online(nowMs: number): GroupShardConnections;
}

interface ShardEntry {
  members: number;
  viewers: number;
  reportedAt: number | null;
  /** 领票时刻（尚未被汇报覆盖的待连接）。 */
  admits: number[];
}

export function createGroupFanoutRoster(
  options: { readonly capacity?: number } = {},
): GroupFanoutRoster {
  const capacity = options.capacity ?? GROUP_FANOUT_SHARD_CAPACITY;
  const shards = new Map<number, ShardEntry>();

  const entryOf = (shard: number): ShardEntry => {
    let entry = shards.get(shard);
    if (entry === undefined) {
      entry = { members: 0, viewers: 0, reportedAt: null, admits: [] };
      shards.set(shard, entry);
    }
    return entry;
  };
  const reported = (entry: ShardEntry, nowMs: number) =>
    entry.reportedAt !== null && nowMs - entry.reportedAt <= REPORT_STALE_MS
      ? entry.members + entry.viewers
      : 0;
  const pending = (entry: ShardEntry, nowMs: number) =>
    entry.admits.filter((at) => nowMs - at <= PENDING_STALE_MS).length;
  const loads = (nowMs: number): number[] => {
    const result: number[] = [];
    for (const [shard, entry] of shards)
      result[shard] = reported(entry, nowMs) + pending(entry, nowMs);
    return result;
  };

  return {
    admit(nowMs) {
      const current = loads(nowMs);
      const online = current.reduce((sum, load) => sum + (load ?? 0), 0);
      const shard = assignGroupFanoutShard(current, groupFanoutShardCount(online + 1, capacity));
      const entry = entryOf(shard);
      entry.admits = [...entry.admits.filter((at) => nowMs - at <= PENDING_STALE_MS), nowMs];
      return shard;
    },
    report(shard, connections, nowMs) {
      if (!Number.isInteger(shard) || shard < 0 || shard >= GROUP_FANOUT_MAX_SHARDS) return;
      const entry = entryOf(shard);
      entry.members = connections.members;
      entry.viewers = connections.viewers;
      entry.reportedAt = nowMs;
      entry.admits = entry.admits.filter((at) => nowMs - at < PENDING_CONNECT_GRACE_MS);
    },
    activeShards(nowMs) {
      return [...shards.keys()]
        .filter((shard) => {
          const entry = shards.get(shard)!;
          return reported(entry, nowMs) + pending(entry, nowMs) > 0;
        })
        .sort((a, b) => a - b);
    },
    online(nowMs) {
      let members = 0;
      let viewers = 0;
      for (const entry of shards.values()) {
        if (reported(entry, nowMs) === 0) continue;
        members += entry.members;
        viewers += entry.viewers;
      }
      return { members, viewers };
    },
  };
}
