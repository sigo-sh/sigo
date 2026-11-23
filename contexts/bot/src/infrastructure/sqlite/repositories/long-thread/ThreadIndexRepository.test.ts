import { describe, expect, it } from "vitest";

import { createNodeSqliteOwnerStorage } from "@sigla/do-sqlite/testing";

import { openTestOwnerDatabase } from "../../__fixtures__/ownerDb";
import type { ThreadIndexEntry } from "./ThreadIndexRepository";

function setup() {
  const storage = createNodeSqliteOwnerStorage();
  const db = openTestOwnerDatabase(storage, { now: () => new Date("2026-11-07T00:00:00.000Z") });
  for (const botId of ["b1", "b2"]) {
    storage.sql.exec(
      `INSERT INTO bot_bots (bot_id, name, instructions, session_name, created_at, updated_at)
       VALUES (?, 'Scout', '', ?, 'x', 'x')`,
      botId,
      `bot-${botId}`,
    );
  }
  storage.sql.exec(
    `INSERT INTO bot_runs (run_id, bot_id, source, status, started_at, model_slot, provider, model_id)
     VALUES ('r1', 'b1', 'user', 'succeeded', 'x', 'chat', 'deepseek', 'deepseek-flash')`,
  );
  return { db, storage };
}

function entry(
  messageId: string,
  text: string | null,
  overrides: Partial<ThreadIndexEntry> = {},
): ThreadIndexEntry {
  return {
    botId: "b1",
    messageId,
    role: "user",
    runId: null,
    recordedAt: new Date("2026-08-01T00:00:00.000Z"),
    contentHash: `h-${messageId}`,
    text,
    ...overrides,
  };
}

const ids = (hits: { messageId: string }[]) => hits.map((hit) => hit.messageId);

describe("ThreadIndexRepository（SIGLA-2019，ADR-0242 §12）", () => {
  it("2 字中文词与 5x 都能命中（trigram 会静默 0 行）", () => {
    const { db } = setup();
    db.threadIndex.upsert([
      entry("m1", "昨晚 ETH 被强平了，心态有点崩"),
      entry("m2", "这次爆仓是因为杠杆开太大"),
      entry("m3", "以后杠杆不超过5x"),
      entry("m4", "今天天气不错"),
    ]);
    const search = (keyword: string) =>
      ids(db.threadIndex.search({ botIds: ["b1"], keywords: [keyword], limit: 10 })).sort();
    expect(search("强平")).toEqual(["m1"]);
    expect(search("爆仓")).toEqual(["m2"]);
    expect(search("杠杆")).toEqual(["m2", "m3"]);
    expect(search("5x")).toEqual(["m3"]);
    expect(search("ETH")).toEqual(["m1"]);
    expect(search("天气晴")).toEqual([]);
    expect(
      ids(db.threadIndex.search({ botIds: ["b1"], keywords: ["强平", "爆仓"], limit: 10 })).sort(),
    ).toEqual(["m1", "m2"]);
  });

  it("重写同一条 = 替换 FTS 行：旧词搜不到、新词搜得到；text null 只记映射", () => {
    const { db } = setup();
    db.threadIndex.upsert([entry("m1", "止损设在 2900")]);
    db.threadIndex.upsert([entry("m1", "止盈设在 3300", { contentHash: "h2" })]);
    db.threadIndex.upsert([entry("m2", null)]);
    expect(ids(db.threadIndex.search({ botIds: ["b1"], keywords: ["止损"], limit: 5 }))).toEqual(
      [],
    );
    expect(ids(db.threadIndex.search({ botIds: ["b1"], keywords: ["止盈"], limit: 5 }))).toEqual([
      "m1",
    ]);
    expect(db.threadIndex.hashesOf("b1", ["m1", "m2", "m3"])).toEqual(
      new Map([
        ["m1", "h2"],
        ["m2", "h-m2"],
      ]),
    );
    // 没有关键词：只列进了 FTS 的
    expect(ids(db.threadIndex.search({ botIds: ["b1"], limit: 5 }))).toEqual(["m1"]);
  });

  it("按 bot、coin / oid 标签、时间过滤", () => {
    const { db } = setup();
    db.runLabels.add("b1", "r1", { coins: ["ETH"], oids: ["42"] });
    db.threadIndex.upsert([
      entry("m1", "开空的理由", { runId: "r1", role: "assistant" }),
      entry("m2", "开空的理由", { recordedAt: new Date("2026-10-01T00:00:00.000Z") }),
      entry("m3", "开空的理由", { botId: "b2" }),
    ]);
    const base = { keywords: ["开空"], limit: 10 };
    expect(ids(db.threadIndex.search({ ...base, botIds: ["b1"] })).sort()).toEqual(["m1", "m2"]);
    expect(ids(db.threadIndex.search({ ...base, botIds: ["b1", "b2"] })).sort()).toEqual([
      "m1",
      "m2",
      "m3",
    ]);
    expect(ids(db.threadIndex.search({ ...base, botIds: ["b1"], coin: "eth" }))).toEqual(["m1"]);
    expect(ids(db.threadIndex.search({ ...base, botIds: ["b1"], oid: "42" }))).toEqual(["m1"]);
    expect(ids(db.threadIndex.search({ ...base, botIds: ["b1"], oid: "43" }))).toEqual([]);
    expect(
      ids(
        db.threadIndex.search({
          ...base,
          botIds: ["b1"],
          since: new Date("2026-09-01T00:00:00.000Z"),
        }),
      ),
    ).toEqual(["m2"]);
    expect(db.runLabels.of("r1")).toEqual({ coins: ["ETH"], oids: ["42"] });
  });

  it("删 bot：映射、FTS、标签零残留，另一个 bot 不受影响", () => {
    const { db, storage } = setup();
    db.runLabels.add("b1", "r1", { coins: ["BTC"], oids: [] });
    db.threadIndex.upsert([entry("m1", "强平"), entry("m2", "强平", { botId: "b2" })]);
    db.bots.delete("b1");
    const count = (table: string) =>
      storage.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`).one().n;
    expect(count("bot_thread_index")).toBe(1);
    expect(count("bot_thread_fts_docsize")).toBe(1);
    expect(count("bot_run_labels")).toBe(0);
    expect(
      ids(db.threadIndex.search({ botIds: ["b1", "b2"], keywords: ["强平"], limit: 5 })),
    ).toEqual(["m2"]);
  });

  it("长消息切成多段文档：尾部的词也命中、只算一条；重写与删除清掉全部段", () => {
    const { db, storage } = setup();
    const long = `${"lorem ".repeat(400_000)}最后被强平了 强平`;
    db.threadIndex.upsert([entry("m1", long)]);
    const docs = () =>
      storage.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM bot_thread_fts_docsize").one().n;
    expect(docs()).toBeGreaterThan(1);
    expect(
      ids(db.threadIndex.search({ botIds: ["b1"], keywords: ["强平", "lorem"], limit: 5 })),
    ).toEqual(["m1"]);
    db.threadIndex.upsert([entry("m1", "短了", { contentHash: "h2" })]);
    expect(docs()).toBe(1);
    db.bots.delete("b1");
    expect(docs()).toBe(0);
  });

  it("回填标记：缺省未完成，标一次即完成", () => {
    const { db } = setup();
    expect(db.threadIndex.backfillCompleted()).toBe(false);
    db.threadIndex.markBackfillCompleted();
    db.threadIndex.markBackfillCompleted();
    expect(db.threadIndex.backfillCompleted()).toBe(true);
  });
});
