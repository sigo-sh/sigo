import { z, type ZodType } from "zod";

import { errorClassOf, type DurableSql, type TraceCarrier } from "./sql";

// 事务 outbox（ADR-0330 §2）：伴随 DO 状态变更的外发先在同一 `transactionSync` 里写一行，由 alarm 里的 `drainOutbox` 投出。
// 语义 = 至少一次：信封 `id` 是 outbox 行 id，消费方按它（或载荷自带的业务幂等键）去重。
// 失败按指数退避 + 抖动重排（上限 10 分钟），满 `maxAttempts` 次置 dead（行留在表里供运营查看）并回调 `onDead` 一次；
// dead 行留 `OUTBOX_DEAD_RETENTION_MS` 后由 drain 顺带删掉（车道配错时存储不无界增长）。
// 要最终一致、不许放弃的 topic（DO → DO 投影）在 drain 里按 topic 把 `maxAttempts` 设成 `OUTBOX_RETRY_FOREVER`。

/** 一次 sink 调用最多交多少条信封：与 Queues `sendBatch` 的每批上限对齐。 */
export const OUTBOX_SINK_BATCH_MAX = 100;
export const OUTBOX_DEFAULT_MAX_ATTEMPTS = 12;
export const OUTBOX_DEFAULT_BUDGET = 200;
export const OUTBOX_BACKOFF_BASE_MS = 1_000;
export const OUTBOX_BACKOFF_CAP_MS = 10 * 60_000;
/** 永不置 dead：退避封顶照旧，一直重试到投成功。 */
export const OUTBOX_RETRY_FOREVER = Number.POSITIVE_INFINITY;
/** dead 行保留多久（供运营查看）后被 drain 顺带删掉。 */
export const OUTBOX_DEAD_RETENTION_MS = 7 * 24 * 60 * 60_000;
/** 一次 drain 至多顺带删多少条过期 dead 行。 */
export const OUTBOX_DEAD_PRUNE_BATCH = 500;

/**
 * 建表迁移片段（每条一句）：各 DO 把它并进自己的 schema 迁移，🔒 只增不改。
 * `coalesce_key` 只在声明了合并键的 topic 上有值；同 topic 同键的活行至多一条（dead 行不占位）。
 */
export const OUTBOX_SCHEMA_MIGRATION: readonly string[] = [
  `CREATE TABLE outbox (
    id TEXT PRIMARY KEY,
    topic TEXT NOT NULL,
    coalesce_key TEXT,
    payload_json TEXT NOT NULL,
    trace_json TEXT,
    created_at INTEGER NOT NULL,
    due_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    dead_at INTEGER
  )`,
  "CREATE INDEX outbox_due ON outbox (due_at) WHERE dead_at IS NULL",
  `CREATE UNIQUE INDEX outbox_coalesce ON outbox (topic, coalesce_key)
    WHERE coalesce_key IS NOT NULL AND dead_at IS NULL`,
];

/**
 * 没有 outbox 表才按 {@link OUTBOX_SCHEMA_MIGRATION} 建：给没有版本化迁移的 DO（建表靠 `IF NOT EXISTS` 的那类）在构造里调。
 * 有版本化迁移的 DO 把 `OUTBOX_SCHEMA_MIGRATION` 并进自己的新版本，不用它。
 * 🔒 只认表在不在：`OUTBOX_SCHEMA_MIGRATION` 以后要加列 / 加索引，必须同时给本函数补增量分支，否则已建表的 DO 拿不到。
 */
export function ensureOutboxSchema(sql: DurableSql): void {
  const [table] = sql
    .exec<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'outbox'",
    )
    .toArray();
  if (table !== undefined) return;
  for (const statement of OUTBOX_SCHEMA_MIGRATION) sql.exec(statement);
}

export interface OutboxTopic<T> {
  readonly name: string;
  readonly schema: ZodType<T>;
  readonly coalesceKey?: ((payload: T) => string) | undefined;
}

/** 声明一个 topic：载荷 schema + 可选合并键（同键只留最新一版，用于投影类）。 */
export function defineOutboxTopic<T>(
  name: string,
  schema: ZodType<T>,
  opts: { coalesceKey?: (payload: T) => string } = {},
): OutboxTopic<T> {
  return { name, schema, coalesceKey: opts.coalesceKey };
}

/**
 * 载荷类型已由生产方的 TS 类型保证、不值得再写一份 zod schema 的 topic（social 的投影 / 提及等内部 DO → DO 投递）：
 * 只校验是对象。要跨信任边界（Queue 消费端会 parse 的推送意图）仍用 {@link defineOutboxTopic}。
 */
export function defineTrustedOutboxTopic<T extends object>(
  name: string,
  opts: { coalesceKey?: (payload: T) => string } = {},
): OutboxTopic<T> {
  return defineOutboxTopic(
    name,
    z.custom<T>((value) => typeof value === "object" && value !== null),
    opts,
  );
}

/** 投给 sink（Queue 消息体）的信封。 */
export interface OutboxEnvelope {
  readonly id: string;
  readonly topic: string;
  readonly payload: unknown;
  readonly trace: TraceCarrier | null;
}

const TraceCarrierSchema = z.object({ sentryTrace: z.string(), baggage: z.string() });

export const OutboxEnvelopeSchema = z.object({
  id: z.string().min(1),
  topic: z.string().min(1),
  payload: z.unknown(),
  trace: TraceCarrierSchema.nullable(),
});

/** 消费端用：消息体是 outbox 信封就拆出来，不是 → null（按旧形状处理）。 */
export function parseOutboxEnvelope(body: unknown): OutboxEnvelope | null {
  const parsed = OutboxEnvelopeSchema.safeParse(body);
  // zod 把 `payload: z.unknown()` 推成可选键，显式写回让返回值满足 `OutboxEnvelope` 的必填 `payload`。
  return parsed.success ? { ...parsed.data, payload: parsed.data.payload } : null;
}

export interface EnqueueContext {
  readonly now: number;
  /** 首次到期时刻（延迟投递，如私信推送晚 10 秒）；默认 = `now`。 */
  readonly dueAt?: number;
  readonly trace: TraceCarrier | null;
  /** 行 id；默认 `crypto.randomUUID()`。 */
  readonly newId?: () => string;
}

/**
 * 同步写一行；🔒 调用方必须在状态变更的同一 `transactionSync` 里调（抛错 = 整个变更回滚）。载荷先过 topic 的 schema。
 * 有合并键且同键还有未投出的行：覆盖载荷、换新 id、清零重试——正在投的旧版本投成功后按旧 id 删不到新行，新版本照常投。
 * 返回这一行的 id。
 */
export function enqueue<T>(
  sql: DurableSql,
  topic: OutboxTopic<T>,
  payload: T,
  ctx: EnqueueContext,
): string {
  const parsed = topic.schema.parse(payload);
  const id = (ctx.newId ?? (() => crypto.randomUUID()))();
  const payloadJson = JSON.stringify(parsed);
  const traceJson = ctx.trace === null ? null : JSON.stringify(ctx.trace);
  const key = topic.coalesceKey?.(parsed) ?? null;
  const dueAt = ctx.dueAt ?? ctx.now;
  if (key !== null) {
    const [existing] = sql
      .exec<{ id: string }>(
        "SELECT id FROM outbox WHERE topic = ? AND coalesce_key = ? AND dead_at IS NULL",
        topic.name,
        key,
      )
      .toArray();
    if (existing !== undefined) {
      sql.exec(
        `UPDATE outbox SET id = ?, payload_json = ?, trace_json = ?, due_at = ?, attempts = 0, last_error = NULL
         WHERE id = ?`,
        id,
        payloadJson,
        traceJson,
        dueAt,
        existing.id,
      );
      return id;
    }
  }
  sql.exec(
    `INSERT INTO outbox (id, topic, coalesce_key, payload_json, trace_json, created_at, due_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    id,
    topic.name,
    key,
    payloadJson,
    traceJson,
    ctx.now,
    dueAt,
  );
  return id;
}

/** 部分成功：`delivered` 里的信封 id 投成功（删行），其余按 `error` 退避。 */
export interface SinkResult {
  readonly delivered: ReadonlySet<string>;
  /** 失败那些行记的异常（只取类名）。 */
  readonly error: unknown;
}

/**
 * 一批信封：返回 void = 整批成功；抛错 = 整批失败；返回 {@link SinkResult} = 逐条结果（只退避失败行，成功行照删，
 * 一条毒丸不拖累同批健康行）。
 */
export interface Sink {
  send(envelopes: readonly OutboxEnvelope[]): Promise<SinkResult | void>;
}

/** topic 名 → sink，在 DO 装配时注册。 */
export type SinkRegistry = Readonly<Record<string, Sink>>;

export interface DeadRow {
  readonly id: string;
  readonly topic: string;
  readonly attempts: number;
  readonly errorClass: string;
}

export interface DrainDeps {
  readonly sql: DurableSql;
  readonly sinks: SinkRegistry;
  readonly now: () => number;
  /** 一次 drain 至多取多少行；默认 `OUTBOX_DEFAULT_BUDGET`。 */
  readonly budget?: number;
  /** 第几次失败置 dead；默认 `OUTBOX_DEFAULT_MAX_ATTEMPTS`。 */
  readonly maxAttempts?: number;
  /** 按 topic 覆盖 `maxAttempts`（如投影类 topic 设 `OUTBOX_RETRY_FOREVER`）。 */
  readonly maxAttemptsByTopic?: Readonly<Record<string, number>>;
  /** 只带 topic 与 errorClass，不带载荷（ADR-0330 §2）。 */
  readonly onDead: (row: DeadRow) => void;
  /** [0, 1) 随机数，抖动用；默认 `Math.random`。 */
  readonly random?: () => number;
}

/** 第 `attempts` 次失败后等多久：指数（1s 起翻倍）封顶 10 分钟，再在 [一半, 全额] 之间抖动。 */
export function outboxBackoffMs(attempts: number, random: () => number = Math.random): number {
  const ceiling = Math.min(
    OUTBOX_BACKOFF_CAP_MS,
    OUTBOX_BACKOFF_BASE_MS * 2 ** Math.max(0, attempts - 1),
  );
  return Math.round(ceiling / 2 + (random() * ceiling) / 2);
}

interface OutboxRow {
  readonly id: string;
  readonly topic: string;
  readonly payload_json: string;
  readonly trace_json: string | null;
  readonly attempts: number;
  [column: string]: string | number | null;
}

/**
 * alarm 里调：先删保留期满的 dead 行，再按到期时刻取一批，按 topic 交给 sink；成功删行，失败退避，满 `maxAttempts` 置 dead
 * 并回调 `onDead`。
 */
export async function drainOutbox(
  deps: DrainDeps,
): Promise<{ delivered: number; nextDueAt: number | null }> {
  const { sql, sinks, onDead } = deps;
  const random = deps.random ?? Math.random;
  pruneDeadOutboxRows(sql, deps.now());
  const rows = sql
    .exec<OutboxRow>(
      `SELECT id, topic, payload_json, trace_json, attempts FROM outbox
       WHERE dead_at IS NULL AND due_at <= ? ORDER BY due_at, rowid LIMIT ?`,
      deps.now(),
      deps.budget ?? OUTBOX_DEFAULT_BUDGET,
    )
    .toArray();
  const byTopic = new Map<string, OutboxRow[]>();
  for (const row of rows) {
    const group = byTopic.get(row.topic);
    if (group === undefined) byTopic.set(row.topic, [row]);
    else group.push(row);
  }

  let delivered = 0;
  for (const [topic, topicRows] of byTopic) {
    for (let start = 0; start < topicRows.length; start += OUTBOX_SINK_BATCH_MAX) {
      const batch = topicRows.slice(start, start + OUTBOX_SINK_BATCH_MAX);
      let result: SinkResult;
      try {
        const sink = sinks[topic];
        if (sink === undefined) throw new OutboxSinkMissing(topic);
        result = (await sink.send(batch.map(envelopeOf))) ?? {
          delivered: new Set(batch.map((row) => row.id)),
          error: null,
        };
      } catch (error) {
        result = { delivered: new Set(), error };
      }
      // 这段 await 期间同键的新版本可能已换了 id：按旧 id 删 / 更新都落空，新版本不受影响。
      const failed = batch.filter((row) => !result.delivered.has(row.id));
      for (const row of batch) {
        if (result.delivered.has(row.id)) sql.exec("DELETE FROM outbox WHERE id = ?", row.id);
      }
      delivered += batch.length - failed.length;
      if (failed.length > 0) {
        const errorClass = errorClassOf(result.error);
        const now = deps.now();
        const maxAttempts =
          deps.maxAttemptsByTopic?.[topic] ?? deps.maxAttempts ?? OUTBOX_DEFAULT_MAX_ATTEMPTS;
        for (const row of failed) {
          const attempts = row.attempts + 1;
          if (attempts >= maxAttempts) {
            sql.exec(
              "UPDATE outbox SET attempts = ?, last_error = ?, dead_at = ? WHERE id = ?",
              attempts,
              errorClass,
              now,
              row.id,
            );
            onDead({ id: row.id, topic, attempts, errorClass });
          } else {
            sql.exec(
              "UPDATE outbox SET attempts = ?, last_error = ?, due_at = ? WHERE id = ?",
              attempts,
              errorClass,
              now + outboxBackoffMs(attempts, random),
              row.id,
            );
          }
        }
      }
    }
  }
  return { delivered, nextDueAt: nextOutboxDueAt(sql) };
}

/** 删 `dead_at` 早于保留期的 dead 行（每次至多 {@link OUTBOX_DEAD_PRUNE_BATCH} 条）；drain 开头顺带调。 */
export function pruneDeadOutboxRows(sql: DurableSql, nowMs: number): void {
  sql.exec(
    `DELETE FROM outbox WHERE id IN (
       SELECT id FROM outbox WHERE dead_at IS NOT NULL AND dead_at <= ? LIMIT ?
     )`,
    nowMs - OUTBOX_DEAD_RETENTION_MS,
    OUTBOX_DEAD_PRUNE_BATCH,
  );
}

/** alarm 合成用：未 dead 的行里最早的下次到期时刻；没有 → null。 */
export function nextOutboxDueAt(sql: DurableSql): number | null {
  const [row] = sql
    .exec<{ due: number | null }>("SELECT MIN(due_at) AS due FROM outbox WHERE dead_at IS NULL")
    .toArray();
  return row?.due ?? null;
}

export interface OutboxStats {
  /** 未 dead 的待投行数。 */
  readonly pending: number;
  /** 最老一行入表至今（空 = 0）。 */
  readonly oldestAgeMs: number;
  readonly maxAttempts: number;
  readonly nextDueAt: number | null;
}

/** 指标 / 运维读：未 dead 行的积压概况；`topic` 缺省 = 全表。 */
export function outboxStats(sql: DurableSql, nowMs: number, topic?: string): OutboxStats {
  const [row] = sql
    .exec<{ pending: number; oldest: number | null; attempts: number | null; due: number | null }>(
      `SELECT COUNT(*) AS pending, MIN(created_at) AS oldest, MAX(attempts) AS attempts, MIN(due_at) AS due
       FROM outbox WHERE dead_at IS NULL AND (? IS NULL OR topic = ?)`,
      topic ?? null,
      topic ?? null,
    )
    .toArray();
  return {
    pending: row?.pending ?? 0,
    oldestAgeMs: row?.oldest == null ? 0 : Math.max(0, nowMs - row.oldest),
    maxAttempts: row?.attempts ?? 0,
    nextDueAt: row?.due ?? null,
  };
}

function envelopeOf(row: OutboxRow): OutboxEnvelope {
  return {
    id: row.id,
    topic: row.topic,
    payload: JSON.parse(row.payload_json) as unknown,
    trace: row.trace_json === null ? null : (JSON.parse(row.trace_json) as TraceCarrier),
  };
}

export class OutboxSinkMissing extends Error {
  constructor(topic: string) {
    super(`no outbox sink registered for topic ${topic}`);
    this.name = "OutboxSinkMissing";
  }
}

/** Cloudflare Queue 生产者绑定的子集。 */
export interface QueueProducer {
  sendBatch(messages: Iterable<{ body: unknown; contentType?: "json" }>): Promise<unknown>;
}

/**
 * Queue sink：按 ≤100 条分批 `sendBatch`，消息体 = 信封 `{ id, topic, payload, trace }`。
 * 中途某批抛错 = 已发出的前几批算成功，抛错那批与其后的按失败退避（不再整次重排）。
 */
export function queueSink(queue: QueueProducer): Sink {
  return {
    async send(envelopes) {
      const delivered = new Set<string>();
      for (let start = 0; start < envelopes.length; start += OUTBOX_SINK_BATCH_MAX) {
        const chunk = envelopes.slice(start, start + OUTBOX_SINK_BATCH_MAX);
        try {
          await queue.sendBatch(chunk.map((body) => ({ body, contentType: "json" as const })));
        } catch (error) {
          return { delivered, error };
        }
        for (const envelope of chunk) delivered.add(envelope.id);
      }
      return { delivered, error: null };
    },
  };
}

/**
 * 按信封选 Queue 的 sink（推送按车道分队列，ADR-0330 §4）：逐条 `route`（抛错 = 只这一条失败），再每条 Queue 按原顺序走
 * {@link queueSink} 的分批。逐条回结果：一条 Queue 失败不拖累另一条 Queue 已投成功的行。
 */
export function routedQueueSink(route: (envelope: OutboxEnvelope) => QueueProducer): Sink {
  return {
    async send(envelopes) {
      const byQueue = new Map<QueueProducer, OutboxEnvelope[]>();
      let error: unknown = null;
      for (const envelope of envelopes) {
        let queue: QueueProducer;
        try {
          queue = route(envelope);
        } catch (routeError) {
          error ??= routeError;
          continue;
        }
        const group = byQueue.get(queue);
        if (group === undefined) byQueue.set(queue, [envelope]);
        else group.push(envelope);
      }
      const delivered = new Set<string>();
      for (const [queue, group] of byQueue) {
        const result = await queueSink(queue).send(group);
        if (result === undefined) continue;
        for (const id of result.delivered) delivered.add(id);
        if (result.delivered.size < group.length) error ??= result.error;
      }
      return { delivered, error };
    },
  };
}
