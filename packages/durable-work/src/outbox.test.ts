import { DatabaseSync } from "node:sqlite";

import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  defineOutboxTopic,
  defineTrustedOutboxTopic,
  drainOutbox,
  enqueue,
  ensureOutboxSchema,
  nextOutboxDueAt,
  OUTBOX_BACKOFF_CAP_MS,
  OUTBOX_DEAD_RETENTION_MS,
  OUTBOX_RETRY_FOREVER,
  OUTBOX_SCHEMA_MIGRATION,
  outboxBackoffMs,
  outboxStats,
  parseOutboxEnvelope,
  queueSink,
  routedQueueSink,
  type DeadRow,
  type OutboxEnvelope,
  type Sink,
} from "./outbox";
import type { DurableSql, SqlRow, SqlValue } from "./sql";

/** DO SQLite 的 node:sqlite 替身（做法同 contexts/social 的 nodeSqliteStorage）：`transactionSync` 抛错即回滚。 */
function createStorage() {
  const db = new DatabaseSync(":memory:");
  const sql: DurableSql = {
    exec<T extends SqlRow = SqlRow>(query: string, ...bindings: SqlValue[]) {
      const params = bindings.map((value) =>
        value instanceof ArrayBuffer ? new Uint8Array(value) : value,
      );
      const rows = db
        .prepare(query)
        .all(...params)
        .map((row) => ({ ...row }) as T);
      return { toArray: () => rows };
    },
  };
  for (const statement of OUTBOX_SCHEMA_MIGRATION) sql.exec(statement);
  return {
    sql,
    transactionSync<T>(fn: () => T): T {
      db.exec("BEGIN");
      try {
        const result = fn();
        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    rows: () =>
      sql
        .exec<{
          id: string;
          topic: string;
          payload_json: string;
          attempts: number;
          due_at: number;
          dead_at: number | null;
          last_error: string | null;
        }>("SELECT id, topic, payload_json, attempts, due_at, dead_at, last_error FROM outbox")
        .toArray(),
  };
}

const PING = defineOutboxTopic("ping", z.strictObject({ n: z.number() }));
const PROJECTION = defineOutboxTopic(
  "projection",
  z.strictObject({ key: z.string(), value: z.number() }),
  { coalesceKey: (payload) => payload.key },
);
const TRACE = { sentryTrace: "abc-def-1", baggage: "sentry-environment=testnet" };

function recordingSink(): Sink & { batches: OutboxEnvelope[][] } {
  const batches: OutboxEnvelope[][] = [];
  return {
    batches,
    send(envelopes) {
      batches.push([...envelopes]);
      return Promise.resolve();
    },
  };
}

function failingSink(times: number, inner: Sink): Sink & { calls: number } {
  const sink = {
    calls: 0,
    async send(envelopes: readonly OutboxEnvelope[]) {
      sink.calls += 1;
      if (sink.calls <= times) throw new TypeError("queue down");
      await inner.send(envelopes);
    },
  };
  return sink;
}

describe("enqueue", () => {
  it("事务回滚则 outbox 行不在；提交则在，带 trace", () => {
    const storage = createStorage();
    expect(() =>
      storage.transactionSync(() => {
        enqueue(storage.sql, PING, { n: 1 }, { now: 10, trace: TRACE });
        throw new Error("state change failed");
      }),
    ).toThrow("state change failed");
    expect(storage.rows()).toEqual([]);

    storage.transactionSync(() => enqueue(storage.sql, PING, { n: 2 }, { now: 10, trace: TRACE }));
    expect(storage.rows()).toMatchObject([{ topic: "ping", payload_json: '{"n":2}', due_at: 10 }]);
  });

  it("载荷不合 schema 直接抛（调用方的事务跟着回滚）", () => {
    const storage = createStorage();
    expect(() =>
      enqueue(storage.sql, PING, { n: "x" } as unknown as { n: number }, { now: 0, trace: null }),
    ).toThrow();
    expect(storage.rows()).toEqual([]);
  });

  it("合并键：同键第二次 enqueue 覆盖载荷、换新 id；不同键各一行", () => {
    const storage = createStorage();
    const first = enqueue(storage.sql, PROJECTION, { key: "a", value: 1 }, { now: 0, trace: null });
    const second = enqueue(
      storage.sql,
      PROJECTION,
      { key: "a", value: 2 },
      { now: 5, trace: null },
    );
    enqueue(storage.sql, PROJECTION, { key: "b", value: 9 }, { now: 6, trace: null });
    expect(second).not.toBe(first);
    expect(
      storage
        .rows()
        .map((row) => [row.id === second, JSON.parse(row.payload_json) as unknown, row.due_at]),
    ).toEqual([
      [true, { key: "a", value: 2 }, 5],
      [false, { key: "b", value: 9 }, 6],
    ]);
  });

  it("dueAt：首次到期晚于入表时刻（延迟投递），到点前 drain 不取", async () => {
    const storage = createStorage();
    enqueue(storage.sql, PING, { n: 1 }, { now: 100, dueAt: 10_100, trace: null });
    expect(storage.rows()).toMatchObject([{ due_at: 10_100 }]);
    const sink = recordingSink();
    const early = await drainOutbox({
      sql: storage.sql,
      sinks: { ping: sink },
      now: () => 10_099,
      onDead: () => undefined,
    });
    expect(early).toEqual({ delivered: 0, nextDueAt: 10_100 });
    const due = await drainOutbox({
      sql: storage.sql,
      sinks: { ping: sink },
      now: () => 10_100,
      onDead: () => undefined,
    });
    expect(due.delivered).toBe(1);
  });
});

describe("ensureOutboxSchema", () => {
  it("没有 outbox 表才建；重复调用不报错，已有行原样保留", () => {
    const db = new DatabaseSync(":memory:");
    const sql: DurableSql = {
      exec<T extends SqlRow = SqlRow>(query: string, ...bindings: SqlValue[]) {
        const rows = db
          .prepare(query)
          .all(...(bindings as (string | number | null)[]))
          .map((row) => ({ ...row }) as T);
        return { toArray: () => rows };
      },
    };
    ensureOutboxSchema(sql);
    enqueue(sql, PING, { n: 1 }, { now: 0, trace: null });
    ensureOutboxSchema(sql);
    expect(sql.exec("SELECT topic FROM outbox").toArray()).toEqual([{ topic: "ping" }]);
  });
});

describe("drainOutbox", () => {
  it("投出信封 { id, topic, payload, trace }，成功删行", async () => {
    const storage = createStorage();
    const id = enqueue(storage.sql, PING, { n: 1 }, { now: 0, trace: TRACE });
    const sink = recordingSink();
    const result = await drainOutbox({
      sql: storage.sql,
      sinks: { ping: sink },
      now: () => 0,
      onDead: vi.fn(),
    });
    expect(result).toEqual({ delivered: 1, nextDueAt: null });
    expect(sink.batches).toEqual([[{ id, topic: "ping", payload: { n: 1 }, trace: TRACE }]]);
    expect(storage.rows()).toEqual([]);
  });

  it("sink 失败按退避重排、attempts 递增；未到期不取；恢复后投一次即删", async () => {
    const storage = createStorage();
    enqueue(storage.sql, PING, { n: 1 }, { now: 0, trace: null });
    const delivered = recordingSink();
    const sink = failingSink(2, delivered);
    const deps = { sql: storage.sql, sinks: { ping: sink }, onDead: vi.fn(), random: () => 0 };

    let now = 0;
    expect(await drainOutbox({ ...deps, now: () => now })).toEqual({
      delivered: 0,
      nextDueAt: outboxBackoffMs(1, () => 0),
    });
    expect(storage.rows()).toMatchObject([{ attempts: 1, last_error: "TypeError", due_at: 500 }]);

    // 没到期：不取，sink 不被调。
    now = 499;
    await drainOutbox({ ...deps, now: () => now });
    expect(sink.calls).toBe(1);

    now = 500;
    await drainOutbox({ ...deps, now: () => now });
    expect(storage.rows()).toMatchObject([{ attempts: 2, due_at: 500 + 1_000 }]);

    now = 1_500;
    expect(await drainOutbox({ ...deps, now: () => now })).toEqual({
      delivered: 1,
      nextDueAt: null,
    });
    expect(delivered.batches.flat()).toHaveLength(1);
    expect(deps.onDead).not.toHaveBeenCalled();
  });

  it("第 maxAttempts 次失败置 dead，onDead 只调一次；dead 行不再取、不算下次到期", async () => {
    const storage = createStorage();
    const id = enqueue(storage.sql, PING, { n: 1 }, { now: 0, trace: null });
    const onDead = vi.fn<(row: DeadRow) => void>();
    const sink = failingSink(Number.POSITIVE_INFINITY, recordingSink());
    let now = 0;
    for (let round = 0; round < 6; round += 1) {
      await drainOutbox({
        sql: storage.sql,
        sinks: { ping: sink },
        now: () => now,
        maxAttempts: 3,
        onDead,
      });
      now += OUTBOX_BACKOFF_CAP_MS;
    }
    expect(sink.calls).toBe(3);
    expect(onDead).toHaveBeenCalledTimes(1);
    expect(onDead).toHaveBeenCalledWith({
      id,
      topic: "ping",
      attempts: 3,
      errorClass: "TypeError",
    });
    expect(storage.rows()).toMatchObject([{ id, attempts: 3, dead_at: 2 * OUTBOX_BACKOFF_CAP_MS }]);
    expect(nextOutboxDueAt(storage.sql)).toBeNull();
  });

  it("maxAttemptsByTopic 设 OUTBOX_RETRY_FOREVER：远超默认次数也不置 dead，退避封顶照旧", async () => {
    const storage = createStorage();
    enqueue(storage.sql, PING, { n: 1 }, { now: 0, trace: null });
    const onDead = vi.fn();
    const sink = failingSink(Number.POSITIVE_INFINITY, recordingSink());
    let now = 0;
    for (let round = 0; round < 20; round += 1) {
      await drainOutbox({
        sql: storage.sql,
        sinks: { ping: sink },
        now: () => now,
        maxAttempts: 3,
        maxAttemptsByTopic: { ping: OUTBOX_RETRY_FOREVER },
        random: () => 0.999_999,
        onDead,
      });
      now += OUTBOX_BACKOFF_CAP_MS;
    }
    expect(sink.calls).toBe(20);
    expect(onDead).not.toHaveBeenCalled();
    expect(storage.rows()).toMatchObject([{ attempts: 20, dead_at: null }]);
    // 第 20 次失败后按封顶退避（10 分钟）重排，仍在排队。
    expect(nextOutboxDueAt(storage.sql)).toBe(now);
  });

  it("dead 行保留期满后由 drain 顺带删掉；未满的留着", async () => {
    const storage = createStorage();
    const old = enqueue(storage.sql, PING, { n: 1 }, { now: 0, trace: null });
    const fresh = enqueue(storage.sql, PING, { n: 2 }, { now: 0, trace: null });
    storage.sql.exec("UPDATE outbox SET dead_at = ? WHERE id = ?", 1_000, old);
    storage.sql.exec("UPDATE outbox SET dead_at = ? WHERE id = ?", 5_000, fresh);
    const deps = { sql: storage.sql, sinks: {}, onDead: vi.fn() };
    await drainOutbox({ ...deps, now: () => 1_000 + OUTBOX_DEAD_RETENTION_MS - 1 });
    expect(storage.rows().map((row) => row.id)).toEqual([old, fresh]);
    await drainOutbox({ ...deps, now: () => 1_000 + OUTBOX_DEAD_RETENTION_MS });
    expect(storage.rows().map((row) => row.id)).toEqual([fresh]);
  });

  it("sink 逐条回结果：一条毒丸只退避它自己，同批健康行照删、不记失败", async () => {
    const storage = createStorage();
    const ids = [1, 2, 3].map((n) => enqueue(storage.sql, PING, { n }, { now: 0, trace: null }));
    const poison = ids[1]!;
    const sink: Sink = {
      send(envelopes) {
        return Promise.resolve({
          delivered: new Set(envelopes.filter((e) => e.id !== poison).map((e) => e.id)),
          error: new RangeError("poison"),
        });
      },
    };
    const result = await drainOutbox({
      sql: storage.sql,
      sinks: { ping: sink },
      now: () => 0,
      random: () => 0,
      onDead: vi.fn(),
    });
    expect(result).toEqual({ delivered: 2, nextDueAt: 500 });
    expect(storage.rows()).toMatchObject([
      { id: poison, attempts: 1, last_error: "RangeError", due_at: 500 },
    ]);
  });

  it("没注册 sink 的 topic 记 OutboxSinkMissing 并退避", async () => {
    const storage = createStorage();
    enqueue(storage.sql, PING, { n: 1 }, { now: 0, trace: null });
    await drainOutbox({ sql: storage.sql, sinks: {}, now: () => 0, onDead: vi.fn() });
    expect(storage.rows()).toMatchObject([{ attempts: 1, last_error: "OutboxSinkMissing" }]);
  });

  it("投递途中同键被覆盖：旧版本投成功不删新版本，下一轮投新版本", async () => {
    const storage = createStorage();
    enqueue(storage.sql, PROJECTION, { key: "a", value: 1 }, { now: 0, trace: null });
    const seen: unknown[] = [];
    const sink: Sink = {
      send(envelopes) {
        seen.push(...envelopes.map((envelope) => envelope.payload));
        if (seen.length === 1) {
          enqueue(storage.sql, PROJECTION, { key: "a", value: 2 }, { now: 0, trace: null });
        }
        return Promise.resolve();
      },
    };
    const deps = { sql: storage.sql, sinks: { projection: sink }, now: () => 0, onDead: vi.fn() };
    expect((await drainOutbox(deps)).nextDueAt).toBe(0);
    await drainOutbox(deps);
    expect(seen).toEqual([
      { key: "a", value: 1 },
      { key: "a", value: 2 },
    ]);
    expect(storage.rows()).toEqual([]);
  });

  it("一次交给 sink 至多 100 条，budget 限一次取多少行", async () => {
    const storage = createStorage();
    for (let n = 0; n < 250; n += 1) enqueue(storage.sql, PING, { n }, { now: n, trace: null });
    const sink = recordingSink();
    const result = await drainOutbox({
      sql: storage.sql,
      sinks: { ping: sink },
      now: () => 1_000,
      budget: 230,
      onDead: vi.fn(),
    });
    expect(sink.batches.map((batch) => batch.length)).toEqual([100, 100, 30]);
    expect(sink.batches.flat().map((envelope) => (envelope.payload as { n: number }).n)).toEqual(
      Array.from({ length: 230 }, (_, n) => n),
    );
    expect(result).toEqual({ delivered: 230, nextDueAt: 230 });
  });
});

describe("nextOutboxDueAt", () => {
  it("取未 dead 行里最早的到期时刻；空表 null", () => {
    const storage = createStorage();
    expect(nextOutboxDueAt(storage.sql)).toBeNull();
    enqueue(storage.sql, PING, { n: 1 }, { now: 300, trace: null });
    enqueue(storage.sql, PING, { n: 2 }, { now: 100, trace: null });
    enqueue(storage.sql, PING, { n: 3 }, { now: 200, trace: null });
    expect(nextOutboxDueAt(storage.sql)).toBe(100);
  });
});

describe("outboxBackoffMs", () => {
  it("指数翻倍、抖动在 [一半, 全额]、封顶 10 分钟", () => {
    expect([1, 2, 3].map((attempts) => outboxBackoffMs(attempts, () => 0))).toEqual([
      500, 1_000, 2_000,
    ]);
    expect(outboxBackoffMs(3, () => 0.999_999)).toBe(4_000);
    expect(outboxBackoffMs(40, () => 0.999_999)).toBe(OUTBOX_BACKOFF_CAP_MS);
    expect(outboxBackoffMs(40, () => 0)).toBe(OUTBOX_BACKOFF_CAP_MS / 2);
  });
});

describe("queueSink", () => {
  it("按 100 条一批 sendBatch，消息体是信封、contentType json", async () => {
    const sendBatch = vi.fn<(messages: Iterable<{ body: unknown }>) => Promise<void>>(() =>
      Promise.resolve(),
    );
    const envelopes = Array.from({ length: 205 }, (_, n) => ({
      id: `id-${n}`,
      topic: "ping",
      payload: { n },
      trace: null,
    }));
    await queueSink({ sendBatch }).send(envelopes);
    const batches = sendBatch.mock.calls.map(([messages]) => [...messages]);
    expect(batches.map((batch) => batch.length)).toEqual([100, 100, 5]);
    expect(batches[0]?.[0]).toEqual({ body: envelopes[0], contentType: "json" });
  });

  it("中途某批抛错：前面已发出的批算成功，抛错那批及其后算失败", async () => {
    let calls = 0;
    const envelopes = Array.from({ length: 205 }, (_, n) => ({
      id: `id-${n}`,
      topic: "ping",
      payload: { n },
      trace: null,
    }));
    const result = await queueSink({
      sendBatch() {
        calls += 1;
        return calls === 2 ? Promise.reject(new TypeError("down")) : Promise.resolve();
      },
    }).send(envelopes);
    expect(calls).toBe(2);
    expect(result?.delivered).toEqual(new Set(envelopes.slice(0, 100).map((e) => e.id)));
    expect(result?.error).toEqual(new TypeError("down"));
  });
});

describe("routedQueueSink", () => {
  it("逐条按 route 选 Queue，同一 Queue 的信封保序、按 100 条一批", async () => {
    const sent = { a: [] as unknown[][], b: [] as unknown[][] };
    const queue = (name: "a" | "b") => ({
      sendBatch(messages: Iterable<{ body: unknown }>) {
        sent[name].push([...messages].map((message) => message.body));
        return Promise.resolve();
      },
    });
    const queues = { a: queue("a"), b: queue("b") };
    const envelopes = Array.from({ length: 103 }, (_, n) => ({
      id: `id-${n}`,
      topic: "ping",
      payload: { n },
      trace: null,
    }));
    await routedQueueSink((envelope) =>
      (envelope.payload as { n: number }).n % 2 === 0 ? queues.a : queues.b,
    ).send(envelopes);
    expect(sent.a.map((batch) => batch.length)).toEqual([52]);
    expect(sent.b.map((batch) => batch.length)).toEqual([51]);
    expect(sent.a[0]?.[1]).toEqual(envelopes[2]);
  });

  it("route 抛错只算那一条失败；其余照发、算成功", async () => {
    const sendBatch = vi.fn((messages: Iterable<{ body: unknown }>) => {
      void [...messages];
      return Promise.resolve();
    });
    const result = await routedQueueSink((envelope) => {
      if (envelope.id === "bad") throw new TypeError("unknown lane");
      return { sendBatch };
    }).send([
      { id: "bad", topic: "ping", payload: {}, trace: null },
      { id: "ok", topic: "ping", payload: {}, trace: null },
    ]);
    expect(result).toEqual({ delivered: new Set(["ok"]), error: new TypeError("unknown lane") });
    expect(sendBatch).toHaveBeenCalledTimes(1);
  });

  it("一条 Queue 失败不拖累另一条 Queue 已投成功的行", async () => {
    const up = { sendBatch: () => Promise.resolve() };
    const down = { sendBatch: () => Promise.reject(new TypeError("lane down")) };
    const result = await routedQueueSink((envelope) => (envelope.id === "a" ? up : down)).send([
      { id: "a", topic: "ping", payload: {}, trace: null },
      { id: "b", topic: "ping", payload: {}, trace: null },
    ]);
    expect(result).toEqual({ delivered: new Set(["a"]), error: new TypeError("lane down") });
  });
});

describe("parseOutboxEnvelope", () => {
  it("信封拆出来；旧形状（裸意图）→ null", () => {
    const envelope = { id: "x", topic: "ping", payload: { n: 1 }, trace: TRACE };
    expect(parseOutboxEnvelope(envelope)).toEqual(envelope);
    expect(parseOutboxEnvelope({ v: 1, kind: "strategy" })).toBeNull();
  });
});

describe("defineTrustedOutboxTopic", () => {
  it("只校验是对象；合并键照常生效", () => {
    const storage = createStorage();
    const topic = defineTrustedOutboxTopic<{ key: string; v: number }>("trusted", {
      coalesceKey: (payload) => payload.key,
    });
    enqueue(storage.sql, topic, { key: "a", v: 1 }, { now: 1, trace: null });
    enqueue(storage.sql, topic, { key: "a", v: 2 }, { now: 2, trace: null });
    expect(storage.rows()).toHaveLength(1);
    expect(() => enqueue(storage.sql, topic, null as never, { now: 3, trace: null })).toThrow();
  });
});

describe("outboxStats", () => {
  it("积压数 / 最老年龄 / 最大重试 / 最早到期，可按 topic 过滤，dead 行不计", () => {
    const storage = createStorage();
    expect(outboxStats(storage.sql, 1_000)).toEqual({
      pending: 0,
      oldestAgeMs: 0,
      maxAttempts: 0,
      nextDueAt: null,
    });
    enqueue(storage.sql, PING, { n: 1 }, { now: 100, dueAt: 500, trace: null });
    enqueue(storage.sql, PROJECTION, { key: "k", value: 1 }, { now: 300, trace: null });
    expect(outboxStats(storage.sql, 1_000)).toEqual({
      pending: 2,
      oldestAgeMs: 900,
      maxAttempts: 0,
      nextDueAt: 300,
    });
    expect(outboxStats(storage.sql, 1_000, "ping").pending).toBe(1);
  });
});
