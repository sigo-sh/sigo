/**
 * CI 闸「DO migrations 只增不改」（ADR-0188 §2.7，同 apps/bot / apps/strategy）：ExecutionOwner 的 schema 迁移集
 *（`TRADE_EXECUTION_MIGRATIONS`）与 wrangler 的 DO class migrations 都只许在末尾追加。新增版本后跑
 * `UPDATE_DO_MIGRATIONS_SNAPSHOT=1 pnpm -F execution test` 追加快照；已有条目被改、被删、被重排一律红。
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { parse } from "jsonc-parser";
import { describe, expect, it } from "vitest";

import { recordStatements } from "@sigla/do-sqlite";
import { TRADE_EXECUTION_MIGRATIONS } from "@sigla/trade-execution/server";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SNAPSHOT_PATH = path.join(ROOT, "src/doMigrations.snapshot.json");

interface Snapshot {
  readonly ownerSchema: readonly { readonly version: number; readonly sql: readonly string[] }[];
  readonly wrangler: Readonly<Record<string, readonly unknown[]>>;
}

function current(): Snapshot {
  const read = (file: string) =>
    parse(readFileSync(path.join(ROOT, file), "utf8")) as {
      migrations?: unknown[];
      env?: { mainnet?: { migrations?: unknown[] } };
    };
  const config = read("wrangler.jsonc");
  return {
    ownerSchema: TRADE_EXECUTION_MIGRATIONS.migrations.map((migration) => ({
      version: migration.version,
      sql: recordStatements(migration),
    })),
    wrangler: {
      testnet: config.migrations ?? [],
      mainnet: config.env?.mainnet?.migrations ?? config.migrations ?? [],
      local: read("wrangler.local.jsonc").migrations ?? [],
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
    const now = current();
    if (process.env["UPDATE_DO_MIGRATIONS_SNAPSHOT"] === "1") {
      writeFileSync(SNAPSHOT_PATH, JSON.stringify(now, null, 2) + "\n");
      return;
    }
    const committed = JSON.parse(readFileSync(SNAPSHOT_PATH, "utf8")) as Snapshot;
    assertAppendOnly("ownerSchema", committed.ownerSchema, now.ownerSchema);
    for (const [env, migrations] of Object.entries(committed.wrangler)) {
      assertAppendOnly(`wrangler.${env}`, migrations, now.wrangler[env] ?? []);
    }
    expect(
      now,
      "有新迁移：跑 UPDATE_DO_MIGRATIONS_SNAPSHOT=1 pnpm -F execution test 追加快照",
    ).toEqual(committed);
  });
});
