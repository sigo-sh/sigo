// 私信运营指标（ADR-0252 §20，SIGLA-2134）：Analytics Engine，Cloudflare 自带。binding 未配（本地 / 单测）时静默不写。
//
// 🔒 隐私：index1 = 会话 DO 名（按会话采样）；不含 user_id 之外的身份、不含正文 / 预览。
//
// | 事件 | blob2 | double1 | double2 | double3 |
// | -- | -- | -- | -- | -- |
// | dm_send | outcome（ok / duplicate / rejected） | handle_ms（DO 收到发送 RPC → 回 ack 的服务端段；含落库与 outbox 写入，不含客户端往返） | | |
// | dm_fanout | outcome（ok / failed） | attempts（本次之前已失败次数） | | |
// | dm_outbox | | pending（行数） | oldest_age_ms | max_attempts |
//
// 群扇出（ADR-0279 §2 / Consequences，SIGLA-2291）：index1 = 群 ID。按 5 秒节拍聚合后各写一点，不逐帧写。
//
// | 事件 | blob2 | double1 | double2 | double3 | double4 |
// | -- | -- | -- | -- | -- | -- |
// | group_fanout | | rpcs（群 DO → 分片的 deliver 次数） | batches（合批次数） | messages（批内消息数） | failed_rpcs |
// | group_shard | shard（分片号） | members（连接数） | viewers（连接数） | frames（下发帧数） | submit_rpcs（分片 → 群 DO） |
//
// 积压告警：`dm_outbox` 的 oldest_age_ms ≥ 60 s 或 max_attempts ≥ 5 时另打结构化 error 日志
// `dm_fanout_backlog`（Workers Logs 告警规则按事件名订阅）。

/** Analytics Engine 写入端口（`AnalyticsEngineDataset` 的子集）。 */
export interface SocialMetricsSink {
  writeDataPoint(point: { indexes: string[]; blobs: string[]; doubles: number[] }): void;
}

export const DM_BACKLOG_ALERT = { oldestAgeMs: 60_000, attempts: 5 } as const;

export function recordDmSend(
  sink: SocialMetricsSink | undefined,
  conversationId: string,
  outcome: "ok" | "duplicate" | "rejected",
  handleMs: number,
): void {
  sink?.writeDataPoint({
    indexes: [conversationId],
    blobs: ["dm_send", outcome],
    doubles: [handleMs],
  });
}

export function recordDmFanout(
  sink: SocialMetricsSink | undefined,
  conversationId: string,
  outcome: "ok" | "failed",
  attempts: number,
): void {
  sink?.writeDataPoint({
    indexes: [conversationId],
    blobs: ["dm_fanout", outcome],
    doubles: [attempts],
  });
}

export function recordDmOutbox(
  sink: SocialMetricsSink | undefined,
  conversationId: string,
  stats: { readonly pending: number; readonly oldestAgeMs: number; readonly maxAttempts: number },
): void {
  sink?.writeDataPoint({
    indexes: [conversationId],
    blobs: ["dm_outbox", ""],
    doubles: [stats.pending, stats.oldestAgeMs, stats.maxAttempts],
  });
  if (
    stats.oldestAgeMs >= DM_BACKLOG_ALERT.oldestAgeMs ||
    stats.maxAttempts >= DM_BACKLOG_ALERT.attempts
  )
    console.error(
      JSON.stringify({
        event: "dm_fanout_backlog",
        conversationId,
        pending: stats.pending,
        oldestAgeMs: stats.oldestAgeMs,
        maxAttempts: stats.maxAttempts,
      }),
    );
}

export interface GroupFanoutStats {
  readonly rpcs: number;
  readonly batches: number;
  readonly messages: number;
  readonly failedRpcs: number;
}

export function recordGroupFanout(
  sink: SocialMetricsSink | undefined,
  groupId: string,
  stats: GroupFanoutStats,
): void {
  sink?.writeDataPoint({
    indexes: [groupId],
    blobs: ["group_fanout", ""],
    doubles: [stats.rpcs, stats.batches, stats.messages, stats.failedRpcs],
  });
}

export interface GroupShardStats {
  readonly members: number;
  readonly viewers: number;
  readonly frames: number;
  readonly submitRpcs: number;
}

export function recordGroupShard(
  sink: SocialMetricsSink | undefined,
  groupId: string,
  shard: number,
  stats: GroupShardStats,
): void {
  sink?.writeDataPoint({
    indexes: [groupId],
    blobs: ["group_shard", String(shard)],
    doubles: [stats.members, stats.viewers, stats.frames, stats.submitRpcs],
  });
}

/**
 * 群发送规则层（ADR-0282 §1 §5，SIGLA-2302）：每条发送写一点。
 * 🔒 隐私：index1 = 群 ID；blob2 = 规则号 / 拒绝码（`ok` = 放行）；不写正文、不写被拒内容。
 * `durationMs` 是纯规则判定的耗时（不含落库与 outbox），p99 ≤ 2 ms 是 ADR 的预算。
 */
export function recordGroupSendRule(
  sink: SocialMetricsSink | undefined,
  groupId: string,
  outcome: string,
  durationMs: number,
): void {
  sink?.writeDataPoint({
    indexes: [groupId],
    blobs: ["group_send_rule", outcome],
    doubles: [durationMs, 1],
  });
}
