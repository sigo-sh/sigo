import { describe, expect, it } from "vitest";

import { migrateNamespaces } from "@sigla/do-sqlite";
import { createNodeSqliteOwnerStorage } from "@sigla/do-sqlite/testing";

import { openConnectorsDatabase } from "./connectorsDatabase";
import { CONNECTORS_MIGRATIONS } from "./migrationSets";

const NOW = () => new Date("2026-11-20T00:00:00.000Z");

// connectors 命名空间 v1（SIG-143）：由 bot 的 `bot_connection*` 等十二张表迁来，表名前缀 `conn_`。这里守形状：前缀纪律、版本账、HL 种子行，
// 以及跨命名空间后由应用层承担的「删 bot 联动」与对外写账本的自动写计数（不再 JOIN 核心的审批表）。
describe("connectors 的 schema（connectors 命名空间）", () => {
  it("空库跑到最新：v1，表 / 索引全部 conn_ 前缀，十二张表", () => {
    const storage = createNodeSqliteOwnerStorage();

    expect(migrateNamespaces(storage, [CONNECTORS_MIGRATIONS], NOW)).toEqual([
      { namespace: "connectors", from: 0, to: 1, applied: [1] },
    ]);
    const objects = storage.sql
      .exec<{
        type: string;
        name: string;
      }>(
        "SELECT type, name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name <> 'schema_migrations' ORDER BY name",
      )
      .toArray();
    expect(objects.filter((object) => !object.name.startsWith("conn_"))).toEqual([]);
    expect(objects.filter((object) => object.type === "table")).toHaveLength(12);
  });

  it("种子行：内置 HL 连接", () => {
    const storage = createNodeSqliteOwnerStorage();
    openConnectorsDatabase(storage, { now: NOW });
    expect(
      storage.sql
        .exec("SELECT connection_id, connector_id, alias, status FROM conn_connections")
        .toArray(),
    ).toEqual([{ connection_id: "hl", connector_id: "hl", alias: "hl", status: "active" }]);
  });

  it("removeBot 清该 bot 的授予、对外写账本与调用账，别的 bot 不动", () => {
    const storage = createNodeSqliteOwnerStorage();
    const repos = openConnectorsDatabase(storage, { now: NOW });
    const { sql } = storage;
    for (const botId of ["b1", "b2"]) {
      sql.exec(
        "INSERT INTO conn_connection_grants (connection_id, bot_id, level, updated_at) VALUES ('hl', ?, 'read', ?)",
        botId,
        "2026-11-20T00:00:00.000Z",
      );
      repos.externalWrites.register({
        approvalId: `a-${botId}`,
        botId,
        connectionId: "hl",
        auto: true,
        sourceRunId: "r1",
        tainted: true,
      });
    }
    expect(
      repos.externalWrites.countAutoSince("b1", "hl", new Date("2026-11-19T00:00:00.000Z")),
    ).toBe(1);
    expect(repos.externalWrites.countTaintedAutoInRun("b1", "r1")).toBe(1);

    repos.connections.removeBot("b1");

    const left = (table: string) =>
      sql
        .exec<{ bot_id: string }>(`SELECT bot_id FROM ${table}`)
        .toArray()
        .map((r) => r.bot_id);
    expect(left("conn_connection_grants")).toEqual(["b2"]);
    expect(left("conn_external_write_executions")).toEqual(["b2"]);
  });
});
