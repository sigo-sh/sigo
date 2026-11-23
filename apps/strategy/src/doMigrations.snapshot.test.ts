/**
 * 闸「DO migrations 只增不改」（ADR-0227 第 2 条，做法同 apps/bot）。三类迁移都只许在末尾追加：
 * 1. StrategyOwner 的 SQLite schema 迁移（`STRATEGY_SCHEMA_MIGRATIONS`）——已发布版本的 SQL 一个字都不许动；
 * 2. ArchiveCollector（行情归档采集，SIGLA-1871）的 SQLite schema 迁移（`ARCHIVE_COLLECTOR_SCHEMA_MIGRATIONS`）——同上；
 * 3. wrangler 的 DO class migrations（每个 env 的 `migrations` 数组）。
 *
 * 快照 = `doMigrations.snapshot.json`。新增版本后跑 `UPDATE_DO_MIGRATIONS_SNAPSHOT=1 pnpm -F strategy test` 追加；
 * 已有条目被改、被删、被重排一律红，追加模式也拒绝。
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  ARCHIVE_COLLECTOR_SCHEMA_MIGRATIONS,
  STRATEGY_SCHEMA_MIGRATIONS,
  type SchemaMigration,
  type SqlExecutor,
} from "@sigla/strategy/server";

import { readWranglerConfig } from "../tests/testing/wranglerConfig";

const SNAPSHOT_PATH = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "doMigrations.snapshot.json",
);

type SchemaSnapshot = readonly { readonly version: number; readonly sql: readonly string[] }[];

interface MigrationSnapshot {
  readonly ownerSchema: SchemaSnapshot;
  /** 快照早于 SIGLA-1871 时没有这一项（按空数组比）。 */
  readonly collectorSchema?: SchemaSnapshot;
  readonly wrangler: Readonly<Record<string, readonly unknown[]>>;
}

function record(migrations: readonly SchemaMigration[]): SchemaSnapshot {
  return migrations.map((migration) => {
    const sql: string[] = [];
    const recorder: SqlExecutor = {
      exec(query) {
        sql.push(query);
        return { toArray: () => [], one: () => ({}) } as never;
      },
    };
    migration.up(recorder);
    return { version: migration.version, sql };
  });
}

function current(): MigrationSnapshot {
  const config = readWranglerConfig("wrangler.jsonc");
  const local = readWranglerConfig("wrangler.local.jsonc");
  return {
    ownerSchema: record(STRATEGY_SCHEMA_MIGRATIONS),
    collectorSchema: record(ARCHIVE_COLLECTOR_SCHEMA_MIGRATIONS),
    wrangler: {
      testnet: config.migrations ?? [],
      mainnet: config.env?.mainnet?.migrations ?? config.migrations ?? [],
      local: local.migrations ?? [],
    },
  };
}

function assertAppendOnly(label: string, committed: readonly unknown[], now: readonly unknown[]) {
  expect(now.length, `${label}：迁移被删除`).toBeGreaterThanOrEqual(committed.length);
  committed.forEach((entry, index) => {
    expect(now[index], `${label} 第 ${index + 1} 条已发布迁移被改动`).toEqual(entry);
  });
}

describe("DO migrations 只增不改", () => {
  it("当前迁移是已提交快照的追加", () => {
    const snapshot = current();
    if (process.env["UPDATE_DO_MIGRATIONS_SNAPSHOT"] === "1") {
      if (existsSync(SNAPSHOT_PATH)) {
        const committed = JSON.parse(readFileSync(SNAPSHOT_PATH, "utf8")) as MigrationSnapshot;
        assertAppendOnly("schema", committed.ownerSchema, snapshot.ownerSchema);
        assertAppendOnly(
          "collector schema",
          committed.collectorSchema ?? [],
          snapshot.collectorSchema ?? [],
        );
        for (const [env, list] of Object.entries(committed.wrangler)) {
          assertAppendOnly(`wrangler ${env}`, list, snapshot.wrangler[env] ?? []);
        }
      }
      writeFileSync(SNAPSHOT_PATH, `${JSON.stringify(snapshot, null, 2)}\n`);
      return;
    }
    const committed = JSON.parse(readFileSync(SNAPSHOT_PATH, "utf8")) as MigrationSnapshot;
    assertAppendOnly("schema", committed.ownerSchema, snapshot.ownerSchema);
    assertAppendOnly(
      "collector schema",
      committed.collectorSchema ?? [],
      snapshot.collectorSchema ?? [],
    );
    for (const [env, list] of Object.entries(committed.wrangler)) {
      assertAppendOnly(`wrangler ${env}`, list, snapshot.wrangler[env] ?? []);
    }
    // 追加了却没更新快照：提醒把新版本记进快照（否则下一次改动它就不受保护）。
    expect(snapshot, "有新迁移未记入快照：UPDATE_DO_MIGRATIONS_SNAPSHOT=1 重跑").toEqual(committed);
  });
});
