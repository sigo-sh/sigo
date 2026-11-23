/**
 * CI 闸「DO migrations 只增不改」（ADR-0188 §2.7）。两类迁移都只许在末尾追加：
 * 1. 所有者 DO 的 SQLite schema 迁移集（`OWNER_MIGRATION_SETS`，ADR-0327 §4）——按命名空间分段，每段已发布版本的
 *    SQL 一个字都不许动；破坏性变更上线有真实用户前允许单版完成，上线后恢复「加新列 → 双写 → 下一版删旧列」两版；
 *    新增命名空间 = 追加一段；整段搬去别的 DO 的命名空间 = 登记进 {@link RETIRED_NAMESPACES}（并由 bot 集追加删表的一版），快照里随之去掉；
 * 2. wrangler 的 DO class migrations（每个 env 的 `migrations` 数组）。
 *
 * 快照 = `doMigrations.snapshot.json`。新增版本后跑 `UPDATE_DO_MIGRATIONS_SNAPSHOT=1 pnpm -F bot test`
 * 追加；已有条目被改、被删、被重排一律红，追加模式也拒绝。
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { recordStatements } from "@sigla/do-sqlite";

import { readWranglerConfig } from "../tests/testing/wranglerConfig";
import { OWNER_MIGRATION_SETS } from "./owner/migrationSets";

const SNAPSHOT_PATH = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "doMigrations.snapshot.json",
);

interface MigrationSnapshot {
  /** 命名空间 → 该集的版本序列。 */
  readonly ownerSchema: Readonly<
    Record<string, readonly { readonly version: number; readonly sql: readonly string[] }[]>
  >;
  readonly wrangler: Readonly<Record<string, readonly unknown[]>>;
}

function recordOwnerSchema(): MigrationSnapshot["ownerSchema"] {
  return Object.fromEntries(
    OWNER_MIGRATION_SETS.map((set) => [
      set.namespace,
      set.migrations.map((migration) => ({
        version: migration.version,
        sql: recordStatements(migration),
      })),
    ]),
  );
}

function recordWrangler(): MigrationSnapshot["wrangler"] {
  const config = readWranglerConfig("wrangler.jsonc");
  const local = readWranglerConfig("wrangler.local.jsonc");
  return {
    testnet: config.migrations ?? [],
    mainnet: config.env?.mainnet?.migrations ?? config.migrations ?? [],
    local: local.migrations ?? [],
  };
}

/**
 * 整段搬出所有者 DO 的命名空间（不再组合进 `OWNER_MIGRATION_SETS`）：登记理由，快照比对跳过它。
 */
const RETIRED_NAMESPACES: Readonly<Record<string, string>> = {
  // SIG-88（ADR-0320 §1）：交易执行环境拆进 apps/execution 的 ExecutionOwner DO，自带同一个迁移集；bot 命名空间的 v1 不再带 `te_` 表（SIG-92 压回 v1）
  trade_execution: "moved to apps/execution ExecutionOwner (SIG-88)",
};

/** `committed` 必须是 `current` 的前缀（逐条深等）。 */
function assertAppendOnly(
  label: string,
  committed: readonly unknown[],
  current: readonly unknown[],
) {
  expect(current.length, `${label}：迁移被删除`).toBeGreaterThanOrEqual(committed.length);
  committed.forEach((entry, index) => {
    expect(current[index], `${label} 第 ${index + 1} 条已发布迁移被改动`).toEqual(entry);
  });
}

describe("DO migrations 只增不改", () => {
  it("当前迁移是已提交快照的追加", () => {
    const committed = JSON.parse(readFileSync(SNAPSHOT_PATH, "utf8")) as MigrationSnapshot;
    const current: MigrationSnapshot = {
      ownerSchema: recordOwnerSchema(),
      wrangler: recordWrangler(),
    };

    for (const [namespace, migrations] of Object.entries(committed.ownerSchema)) {
      if (namespace in RETIRED_NAMESPACES) {
        expect(current.ownerSchema[namespace], `${namespace} 已登记退役却仍在组合`).toBeUndefined();
        continue;
      }
      assertAppendOnly(
        `ownerSchema.${namespace}`,
        migrations,
        current.ownerSchema[namespace] ?? [],
      );
    }
    for (const [env, migrations] of Object.entries(committed.wrangler)) {
      assertAppendOnly(`wrangler.${env}`, migrations, current.wrangler[env] ?? []);
    }

    if (process.env["UPDATE_DO_MIGRATIONS_SNAPSHOT"] === "1") {
      writeFileSync(SNAPSHOT_PATH, JSON.stringify(current, null, 2) + "\n");
    } else {
      expect(
        current,
        "有新迁移：跑 UPDATE_DO_MIGRATIONS_SNAPSHOT=1 pnpm -F bot test 追加快照",
      ).toEqual(committed);
    }
  });
});
