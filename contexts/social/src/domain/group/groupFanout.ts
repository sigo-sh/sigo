// 群扇出的伸缩与合批规则（ADR-0279 §2，SIGLA-2291）：纯函数，群 DO 与扇出分片共用。
// 连接数不是金融值，用整数 number。

/** 单分片规划容量：≤ 1,000 条连接（每条每秒 ≤ 10 帧 ⇒ 单分片 ≤ 1 万帧/s，spike 实测上限的一半）。 */
export const GROUP_FANOUT_SHARD_CAPACITY = 1000;
/** 分片数上限：64 × 1,000 ≈ 6.4 万在线。 */
export const GROUP_FANOUT_MAX_SHARDS = 64;
/** 分片向群 DO 汇报连接数、在线数下发的节拍。 */
export const GROUP_FANOUT_REPORT_INTERVAL_MS = 5_000;
/** 群 DO → 分片的合批窗口。 */
export const GROUP_FANOUT_BATCH_MS = 100;
/** 分片 → 群 DO 的客户端写合批窗口。 */
export const GROUP_SUBMIT_BATCH_MS = 50;

/** `K = clamp(ceil(在线 / 容量), 1, 64)`：取最小的 K 使 K × 容量 ≥ 在线（至多 64 步）。 */
export function groupFanoutShardCount(
  online: number,
  capacity: number = GROUP_FANOUT_SHARD_CAPACITY,
): number {
  let shards = 1;
  while (shards < GROUP_FANOUT_MAX_SHARDS && shards * capacity < online) shards += 1;
  return shards;
}

/**
 * 访客是否降级为 HTTP 轮询（ADR-0279 §7，SIGLA-2297）：分片满载或在线超出 64 个分片（64 × 容量）时，
 * 优先保证成员的连接，访客每 5 秒拉一次快照。`online` = 当前在线 + 这一条连接。
 */
export function groupVisitorPollRequired(
  online: number,
  capacity: number = GROUP_FANOUT_SHARD_CAPACITY,
): boolean {
  return online > capacity * GROUP_FANOUT_MAX_SHARDS;
}

/**
 * 新连接分到哪个分片：`[0, shardCount)` 里连接最少的，同样少取低编号。
 * 扩容时新分片最空，新连接自然流向新分片，已有连接不迁移；缩容时高编号分片不再分配，自然排空。
 * `loads[i]` = 第 i 号分片当前连接数（缺省为 0）。
 */
export function assignGroupFanoutShard(loads: readonly number[], shardCount: number): number {
  let best = 0;
  for (let shard = 1; shard < shardCount; shard += 1)
    if ((loads[shard] ?? 0) < (loads[best] ?? 0)) best = shard;
  return best;
}

/**
 * 合批：静默（距上次发送 ≥ 一个窗口）后的第一条立即发（返回 0），窗口内到达的等到窗口尾一起发。
 * 每个目标每窗口至多一次发送。
 */
export function groupBatchFlushDelay(input: {
  readonly lastFlushAt: number | null;
  readonly now: number;
  readonly windowMs: number;
}): number {
  if (input.lastFlushAt === null) return 0;
  return Math.max(0, input.lastFlushAt + input.windowMs - input.now);
}
