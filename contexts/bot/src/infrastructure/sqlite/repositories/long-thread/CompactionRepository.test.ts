import { describe, expect, it } from "vitest";

import { createNodeSqliteOwnerStorage } from "@sigla/do-sqlite/testing";

import { openTestOwnerDatabase } from "../../__fixtures__/ownerDb";
import { EMPTY_APPROVAL_LEDGER } from "../../../../domain/calculators/approvalLedger";
import type { CompactionModelCall } from "../../../../domain/entities/compaction";

const LEDGER = {
  entries: [{ id: 1, date: "2026-10-01", quote: "不要用 50x 杠杆", revises: null }],
  nextId: 2,
};

const CALL: CompactionModelCall = {
  modelAccess: "byok",
  provider: "deepseek",
  modelId: "deepseek-flash",
  inputTokens: 1200,
  outputTokens: 300,
  cachedTokens: 0,
  costEstimateUsd: "0.00072",
};

function setup() {
  const storage = createNodeSqliteOwnerStorage();
  let id = 0;
  let clock = Date.parse("2026-10-24T08:00:00.000Z");
  const db = openTestOwnerDatabase(storage, {
    now: () => new Date((clock += 1000)),
    newId: () => `id${String(++id).padStart(3, "0")}`,
  });
  storage.sql.exec(
    `INSERT INTO bot_bots (bot_id, name, instructions, session_name, created_at, updated_at)
     VALUES ('b1', 'Scout', '', 'bot-b1', 'x', 'x')`,
  );
  return { db, storage };
}

describe("CompactionRepository", () => {
  it("最新一行即当前摘要与账本，带上产出它的那次请求；降级且没拿到回报的记录 modelCall 为 null", () => {
    const { db } = setup();
    expect(db.compactions.latest("b1")).toBeNull();
    const degraded = db.compactions.insert({
      botId: "b1",
      cutMessageId: "m1",
      summary: "降级",
      ledger: { entries: [], nextId: 1 },
      degraded: true,
      taintSources: [],
      modelOrigin: "custom",
      approvalLedger: EMPTY_APPROVAL_LEDGER,
      callId: null,
    });
    expect(degraded.modelCall).toBeNull();
    // 降级且没拿到回报：花费账判不出来源，来源列照样记下（ADR-0242 §14，SIGLA-2025）
    expect(degraded.modelOrigin).toBe("custom");
    const callId = db.compactions.insertCall("b1", CALL);
    const latest = db.compactions.insert({
      botId: "b1",
      cutMessageId: "m9",
      summary: "新摘要",
      ledger: LEDGER,
      degraded: false,
      taintSources: [{ kind: "web", ref: "example.com" }],
      modelOrigin: "preset",
      approvalLedger: EMPTY_APPROVAL_LEDGER,
      usedSkills: ["morning-brief"],
      callId,
    });
    expect(latest).toMatchObject({
      cutMessageId: "m9",
      ledger: LEDGER,
      modelCall: CALL,
      taintSources: [{ kind: "web", ref: "example.com" }],
      modelOrigin: "preset",
      usedSkills: ["morning-brief"],
    });
    expect(db.compactions.latest("b1")).toEqual(latest);
  });

  it("用量原料是花费账：窗口内每次请求一行，不论有没有落压缩记录", () => {
    const { db } = setup();
    db.compactions.insertCall("b1", CALL);
    db.compactions.insertCall("b1", { ...CALL, modelAccess: "hosted", costEstimateUsd: null });
    const usage = db.compactions.listUsageBetween(
      "2026-10-24T00:00:00.000Z",
      "2026-10-25T00:00:00.000Z",
    );
    expect(usage.map((row) => [row.modelAccess, row.costEstimateUsd])).toEqual([
      ["byok", "0.00072"],
      ["hosted", null],
    ]);
    expect(
      db.compactions.listUsageBetween("2026-10-25T00:00:00.000Z", "2026-10-26T00:00:00.000Z"),
    ).toEqual([]);
  });

  it("审批台账快照随记录存取；坏台账行读出即抛，不静默当空台账", () => {
    const { db, storage } = setup();
    const approvalLedger = {
      receipts: [
        {
          approvalId: "a1",
          kind: "persistent_change",
          action: "propose_routine",
          intent: { name: "BTC 55k" },
          status: "executed",
          result: { ok: true },
          resolvedAt: "2026-10-24T00:00:00.000Z",
          decidedBy: "web",
        },
      ],
      pending: [
        {
          approvalId: "a2",
          kind: "venue_write",
          action: "hl__place_order",
          intent: { coin: "BTC" },
          deadline: "2026-10-25T00:00:00.000Z",
        },
      ],
    } as const;
    const inserted = db.compactions.insert({
      botId: "b1",
      cutMessageId: "m1",
      summary: "s",
      ledger: LEDGER,
      degraded: false,
      taintSources: [],
      modelOrigin: "preset",
      approvalLedger,
      callId: null,
    });
    expect(inserted.approvalLedger).toEqual(approvalLedger);
    storage.sql.exec(`UPDATE bot_compactions SET approval_ledger_json = '{"receipts":[]}'`);
    expect(() => db.compactions.latest("b1")).toThrow();
  });

  it("坏账本行读出即抛，不静默当空账本", () => {
    const { db, storage } = setup();
    db.compactions.insert({
      botId: "b1",
      cutMessageId: "m1",
      summary: "s",
      ledger: LEDGER,
      degraded: false,
      taintSources: [],
      modelOrigin: "preset",
      approvalLedger: EMPTY_APPROVAL_LEDGER,
      callId: null,
    });
    storage.sql.exec(`UPDATE bot_compactions SET ledger_json = '{"entries":[]}'`);
    expect(() => db.compactions.latest("b1")).toThrow();
  });

  it("latestAccepted 跳过降级记录：欠账从最近一次成功的切点之后算", () => {
    const { db } = setup();
    const insert = (cut: string, degraded: boolean) =>
      db.compactions.insert({
        botId: "b1",
        cutMessageId: cut,
        summary: cut,
        ledger: LEDGER,
        degraded,
        taintSources: [],
        modelOrigin: "preset",
        approvalLedger: EMPTY_APPROVAL_LEDGER,
        callId: null,
      });
    expect(db.compactions.latestAccepted("b1")).toBeNull();
    insert("m1", false);
    insert("m2", true);
    insert("m3", true);
    expect(db.compactions.latest("b1")?.cutMessageId).toBe("m3");
    expect(db.compactions.latestAccepted("b1")?.cutMessageId).toBe("m1");
  });

  it("待办：一 bot 一条，覆盖写；摘要已出的带上校验后的正文；删除", () => {
    const { db, storage } = setup();
    expect(db.compactions.job("b1")).toBeNull();
    db.compactions.saveJob("b1", "m1", null);
    expect(db.compactions.job("b1")).toMatchObject({ cutMessageId: "m1", prepared: null });
    const prepared = {
      summary: "## 待跟进\n无",
      ledger: LEDGER,
      callId: null,
      taintSources: [{ kind: "web", ref: "example.com" }],
      modelOrigin: "custom",
    } as const;
    db.compactions.saveJob("b1", "m2", prepared);
    expect(db.compactions.job("b1")).toMatchObject({ cutMessageId: "m2", prepared });
    storage.sql.exec(`UPDATE bot_compaction_jobs SET prepared_json = '{"summary":1}'`);
    expect(() => db.compactions.job("b1")).toThrow();
    db.compactions.deleteJob("b1");
    expect(db.compactions.job("b1")).toBeNull();
  });
});
