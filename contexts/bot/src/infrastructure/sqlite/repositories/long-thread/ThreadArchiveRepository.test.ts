import { describe, expect, it } from "vitest";

import { createNodeSqliteOwnerStorage } from "@sigla/do-sqlite/testing";

import { openTestOwnerDatabase } from "../../__fixtures__/ownerDb";

function setup() {
  const storage = createNodeSqliteOwnerStorage();
  const clock = { at: "2026-11-06T08:00:00.000Z" };
  const db = openTestOwnerDatabase(storage, { now: () => new Date(clock.at) });
  storage.sql.exec(
    `INSERT INTO bot_bots (bot_id, name, instructions, session_name, created_at, updated_at)
     VALUES ('b1', 'Scout', '', 'bot-b1', 'x', 'x')`,
  );
  return { db, storage, clock };
}

describe("ThreadArchiveRepository（SIGLA-2009，ADR-0242 不变量 4 / 6）", () => {
  it("没搬过：null；每次搬家推进叶子、代数与累计行数，失败计数清零", () => {
    const { db, clock } = setup();
    expect(db.threadArchive.get("b1")).toBeNull();
    db.threadArchive.recordFailure("b1", "duplicate_message_id");
    clock.at = "2026-11-06T08:00:02.000Z";
    db.threadArchive.recordArchived("b1", {
      leafId: "m9",
      rows: 10,
      taintSources: [],
      customOrigin: false,
    });
    expect(db.threadArchive.get("b1")).toEqual({
      botId: "b1",
      leafId: "m9",
      generations: 1,
      archivedRows: 10,
      taintSources: [],
      customOrigin: false,
      lastArchivedAt: "2026-11-06T08:00:02.000Z",
      failures: 0,
      lastFailureAt: null,
      lastFailureReason: null,
    });
    db.threadArchive.recordArchived("b1", {
      leafId: "m19",
      rows: 10,
      taintSources: [],
      customOrigin: false,
    });
    expect(db.threadArchive.get("b1")).toMatchObject({
      leafId: "m19",
      generations: 2,
      archivedRows: 20,
    });
  });

  it("污染两位只增不减：搬过污染行之后，再搬干净行也不清", () => {
    const { db } = setup();
    db.threadArchive.recordArchived("b1", {
      leafId: "m9",
      rows: 10,
      taintSources: [{ kind: "web", ref: "example.com" }],
      customOrigin: false,
    });
    db.threadArchive.recordArchived("b1", {
      leafId: "m19",
      rows: 10,
      taintSources: [],
      customOrigin: true,
    });
    db.threadArchive.recordArchived("b1", {
      leafId: "m29",
      rows: 10,
      taintSources: [],
      customOrigin: false,
    });
    expect(db.threadArchive.get("b1")).toMatchObject({
      taintSources: [{ kind: "web", ref: "example.com" }],
      customOrigin: true,
    });
  });

  it("失败留痕：连续失败累加、记最近一次原因，不动已有叶子", () => {
    const { db, clock } = setup();
    db.threadArchive.recordArchived("b1", {
      leafId: "m9",
      rows: 10,
      taintSources: [],
      customOrigin: false,
    });
    db.threadArchive.recordFailure("b1", "duplicate_message_id");
    clock.at = "2026-11-06T08:00:04.000Z";
    db.threadArchive.recordFailure("b1", "internal");
    expect(db.threadArchive.get("b1")).toMatchObject({
      leafId: "m9",
      generations: 1,
      failures: 2,
      lastFailureReason: "internal",
      lastFailureAt: "2026-11-06T08:00:04.000Z",
    });
  });
});
