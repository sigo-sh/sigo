// 手写 outbox → durable-work 通用 outbox 的迁移（群 v26 / 私信 v11）：DROP 旧表前未投的行要搬进新表（SIG-52 review #6）。
import { beforeEach, describe, expect, it } from "vitest";

import { createNodeSqliteStorage } from "../../testing/nodeSqliteStorage";
import { GROUP_SCHEMA_MIGRATIONS } from "./group/groupMigrations";
import { migrateChannelSchema } from "./migrate";
import { CHANNEL_SCHEMA_MIGRATIONS } from "./migrations";
import type { ChannelStorage } from "./sqlStorage";

const now = () => new Date("2026-11-19T00:00:00.000Z");
let storage: ChannelStorage;

interface MovedRow {
  id: string;
  topic: string;
  coalesce_key: string;
  payload_json: string;
  trace_json: string | null;
  created_at: number;
  due_at: number;
  attempts: number;
  dead_at: number | null;
}

function outboxRows() {
  return storage.sql
    .exec<MovedRow & Record<string, string | number | null>>(
      "SELECT id, topic, coalesce_key, payload_json, trace_json, created_at, due_at, attempts, dead_at FROM outbox ORDER BY id",
    )
    .toArray()
    .map((row) => ({ ...row, payload: JSON.parse(row.payload_json) as unknown }));
}

function tableExists(name: string): boolean {
  return (
    storage.sql
      .exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", name)
      .toArray().length > 0
  );
}

beforeEach(() => {
  storage = createNodeSqliteStorage();
});

describe("群 DO schema v26", () => {
  it("projection_outbox / mention_outbox 的未投行搬进 outbox（合并键 / 载荷 / attempts / 到期照旧），旧表删掉", () => {
    migrateChannelSchema(storage, GROUP_SCHEMA_MIGRATIONS.slice(0, 25), now);
    const projection = { kind: "membership", userId: "u1", version: 3, role: "member" };
    storage.sql.exec(
      "INSERT INTO projection_outbox (target, payload_json, version, attempts, next_attempt_at) VALUES (?, ?, ?, ?, ?)",
      "membership:u1",
      JSON.stringify(projection),
      3,
      2,
      5_000,
    );
    const delivery = { groupId: "g1", messageId: "m1", senderId: "s1" };
    storage.sql.exec(
      "INSERT INTO mention_outbox (recipient_id, message_id, payload_json, attempts, next_attempt_at) VALUES (?, ?, ?, ?, ?)",
      "u2",
      "m1",
      JSON.stringify(delivery),
      1,
      7_000,
    );

    expect(migrateChannelSchema(storage, GROUP_SCHEMA_MIGRATIONS, now)).toContain(26);

    expect(outboxRows()).toEqual([
      expect.objectContaining({
        id: "v26-mention:u2:m1",
        topic: "group_mention",
        coalesce_key: "u2:m1",
        payload: { recipientId: "u2", delivery },
        trace_json: null,
        created_at: 7_000,
        due_at: 7_000,
        attempts: 1,
        dead_at: null,
      }),
      expect.objectContaining({
        id: "v26-projection:membership:u1",
        topic: "group_projection",
        coalesce_key: "membership:u1",
        payload: projection,
        due_at: 5_000,
        attempts: 2,
        dead_at: null,
      }),
    ]);
    expect(tableExists("projection_outbox")).toBe(false);
    expect(tableExists("mention_outbox")).toBe(false);
  });
});

describe("私信 DO schema v11", () => {
  it("fanout_outbox 每个收件人搬最高 version 那行；attempts 取最大、到期取最早；旧表删掉", () => {
    migrateChannelSchema(storage, CHANNEL_SCHEMA_MIGRATIONS.slice(0, 10), now);
    const insert = (recipient: string, version: number, attempts: number, next: number) =>
      storage.sql.exec(
        "INSERT INTO fanout_outbox (recipient_id, version, payload_json, attempts, next_attempt_at, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        recipient,
        version,
        JSON.stringify({ version, unread: version }),
        attempts,
        next,
        version * 100,
      );
    insert("u1", 1, 4, 9_000);
    insert("u1", 2, 0, 3_000);
    insert("u2", 5, 1, 6_000);

    expect(migrateChannelSchema(storage, CHANNEL_SCHEMA_MIGRATIONS, now)).toContain(11);

    expect(outboxRows()).toEqual([
      expect.objectContaining({
        id: "v11-fanout:u1",
        topic: "dm_fanout",
        coalesce_key: "u1",
        payload: { recipientId: "u1", update: { version: 2, unread: 2 } },
        created_at: 200,
        due_at: 3_000,
        attempts: 4,
      }),
      expect.objectContaining({
        id: "v11-fanout:u2",
        coalesce_key: "u2",
        payload: { recipientId: "u2", update: { version: 5, unread: 5 } },
        due_at: 6_000,
        attempts: 1,
      }),
    ]);
    expect(tableExists("fanout_outbox")).toBe(false);
  });

  it("旧表空：迁移照常，outbox 为空", () => {
    migrateChannelSchema(storage, CHANNEL_SCHEMA_MIGRATIONS, now);
    expect(outboxRows()).toEqual([]);
  });
});
