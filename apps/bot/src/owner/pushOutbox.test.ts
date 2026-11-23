import { DatabaseSync } from "node:sqlite";

import { describe, expect, it } from "vitest";

import {
  OUTBOX_SCHEMA_MIGRATION,
  type DurableSql,
  type SqlRow,
  type SqlValue,
} from "@sigla/durable-work";
import type { BotPushIntent } from "@sigla/notifications/contract";

import { PushOutbox } from "./pushOutbox";

function sqlite(): DurableSql {
  const db = new DatabaseSync(":memory:");
  const sql: DurableSql = {
    exec<T extends SqlRow = SqlRow>(query: string, ...bindings: SqlValue[]) {
      const rows = db
        .prepare(query)
        .all(...(bindings as (string | number | null)[]))
        .map((row) => ({ ...(row as object) }) as T);
      return { toArray: () => rows };
    },
  };
  for (const statement of OUTBOX_SCHEMA_MIGRATION) sql.exec(statement);
  return sql;
}

function intent(n: number): BotPushIntent {
  return {
    v: 1,
    kind: "bot",
    intentId: `notice-${n}`,
    userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    thread: null,
    template: { key: "owner_dormant" },
    expiresAt: "2026-11-19T00:00:00.000Z",
  };
}

describe("PushOutbox（SIG-131）", () => {
  it("同一同步段多次入表只挂一次节拍；drain 进行中再触发不并发取行（同一意图只投一次）", async () => {
    const sql = sqlite();
    const arms: number[] = [];
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const sent: unknown[] = [];
    const outbox = new PushOutbox({
      sql,
      sinks: {
        bot_push: {
          async send(envelopes) {
            await gate;
            sent.push(...envelopes.map((envelope) => envelope.payload));
          },
        },
      },
      arm: (at) => {
        arms.push(at);
        return Promise.resolve();
      },
      disarm: () => Promise.resolve(),
      now: () => 1_000,
    });
    outbox.enqueue(intent(1));
    outbox.enqueue(intent(2));
    await outbox.resume();
    expect(arms).toEqual([1_000]);

    const first = outbox.drain();
    const second = outbox.drain();
    release();
    await Promise.all([first, second]);
    expect(sent.map((payload) => (payload as BotPushIntent).intentId)).toEqual([
      "notice-1",
      "notice-2",
    ]);
    expect(sql.exec("SELECT id FROM outbox").toArray()).toEqual([]);
  });

  it("drain 收尾 disarm 与入表触发的 arm 交错：arm / disarm 同一条串行链，新 schedule 不被取消（SIG-52 review #8）", async () => {
    const sql = sqlite();
    // Agents SDK schedule 替身：arm = cancel → set；disarm = list → cancel，中间都隔着 I/O。
    const schedules = new Set<number>();
    let enterDisarm: () => void = () => undefined;
    const disarmEntered = new Promise<void>((resolve) => {
      enterDisarm = resolve;
    });
    let releaseDisarm: () => void = () => undefined;
    const disarmGate = new Promise<void>((resolve) => {
      releaseDisarm = resolve;
    });
    let now = 1_000;
    const outbox = new PushOutbox({
      sql,
      sinks: { bot_push: { send: () => Promise.resolve() } },
      arm: async (at) => {
        schedules.clear();
        await Promise.resolve();
        schedules.add(at);
      },
      disarm: async () => {
        enterDisarm();
        await disarmGate;
        const listed = [...schedules];
        await Promise.resolve();
        for (const at of listed) schedules.delete(at);
      },
      now: () => now,
    });
    outbox.enqueue(intent(1));
    await outbox.resume();

    // drain 投完 outbox 空 → 收尾 disarm（卡在 list 之前）。
    const draining = outbox.drain();
    await disarmEntered;
    // 这时新意图入表：挂节拍必须排在 disarm 之后，不能先 set 再被 disarm 列到取消。
    now = 2_000;
    outbox.enqueue(intent(2));
    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
    await flush();
    releaseDisarm();
    await draining;
    // 不再调 resume（它会再挂一次、把丢失掩盖掉）：只等链上已排的步骤走完。
    await flush();

    expect([...schedules]).toEqual([2_000]);
    expect(sql.exec("SELECT id FROM outbox").toArray()).toHaveLength(1);
  });
});
