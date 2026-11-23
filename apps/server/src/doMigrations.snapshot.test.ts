/**
 * CI 闸「DO migrations 只增不改」（ADR-0188 §2.7，同 apps/bot / apps/strategy 的同名闸）。两类迁移都只许在末尾追加：
 * 1. SocialDirectConversation / SocialInbox / SocialGroup DO 的 SQLite schema 迁移数组（`CHANNEL_SCHEMA_MIGRATIONS` /
 *    `INBOX_SCHEMA_MIGRATIONS` / `GROUP_SCHEMA_MIGRATIONS`，ADR-0235 / ADR-0252 / ADR-0279）——已发布版本的 SQL 一个字都不许动；
 * 2. wrangler 的 DO class migrations（每个 env 的 `migrations` 数组）。
 *
 * 快照 = `doMigrations.snapshot.json`。新增版本后跑 `UPDATE_DO_MIGRATIONS_SNAPSHOT=1 pnpm -F server test`
 * 追加；已有条目被改、被删、被重排一律红，追加模式也拒绝。
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";
import { unstable_readConfig } from "wrangler";

import {
  CHANNEL_SCHEMA_MIGRATIONS,
  GROUP_SCHEMA_MIGRATIONS,
  INBOX_SCHEMA_MIGRATIONS,
  type SchemaMigration,
  type SqlExecutor,
} from "@sigla/social/server";

const SNAPSHOT_PATH = fileURLToPath(new URL("./doMigrations.snapshot.json", import.meta.url));
const configPath = (file: string) => fileURLToPath(new URL(`../${file}`, import.meta.url));

interface MigrationSnapshot {
  readonly socialDirectConversationSchema: readonly {
    readonly version: number;
    readonly sql: readonly string[];
  }[];
  /** 首版快照（SIGLA-1922）没有这一项，读旧快照时按空数组比。 */
  readonly socialInboxSchema?: MigrationSnapshot["socialDirectConversationSchema"];
  /** SIGLA-2289 起才有。 */
  readonly socialGroupSchema?: MigrationSnapshot["socialDirectConversationSchema"];
  readonly wrangler: Readonly<Record<string, readonly unknown[]>>;
}

function recordSchema(
  migrations: readonly SchemaMigration[],
): MigrationSnapshot["socialDirectConversationSchema"] {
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

function recordWrangler(): MigrationSnapshot["wrangler"] {
  const read = (file: string, env?: string) =>
    [...(unstable_readConfig({ config: configPath(file), env }).migrations ?? [])] as unknown[];
  return {
    testnet: read("wrangler.jsonc"),
    mainnet: read("wrangler.jsonc", "mainnet"),
    local: read("wrangler.local.jsonc"),
  };
}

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
    const current: MigrationSnapshot = {
      socialDirectConversationSchema: recordSchema(CHANNEL_SCHEMA_MIGRATIONS),
      socialInboxSchema: recordSchema(INBOX_SCHEMA_MIGRATIONS),
      socialGroupSchema: recordSchema(GROUP_SCHEMA_MIGRATIONS),
      wrangler: recordWrangler(),
    };
    if (process.env["UPDATE_DO_MIGRATIONS_SNAPSHOT"] === "1") {
      try {
        const committed = JSON.parse(readFileSync(SNAPSHOT_PATH, "utf8")) as MigrationSnapshot;
        assertAppendOnly(
          "socialDirectConversationSchema",
          committed.socialDirectConversationSchema,
          current.socialDirectConversationSchema,
        );
        assertAppendOnly(
          "socialInboxSchema",
          committed.socialInboxSchema ?? [],
          current.socialInboxSchema ?? [],
        );
        assertAppendOnly(
          "socialGroupSchema",
          committed.socialGroupSchema ?? [],
          current.socialGroupSchema ?? [],
        );
        for (const [env, migrations] of Object.entries(committed.wrangler)) {
          assertAppendOnly(`wrangler.${env}`, migrations, current.wrangler[env] ?? []);
        }
      } catch (error) {
        // 首次建快照（文件不存在）允许；其余错误（含追加检查失败）原样抛出。
        if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
      }
      writeFileSync(SNAPSHOT_PATH, JSON.stringify(current, null, 2) + "\n");
      return;
    }

    const committed = JSON.parse(readFileSync(SNAPSHOT_PATH, "utf8")) as MigrationSnapshot;
    assertAppendOnly(
      "socialDirectConversationSchema",
      committed.socialDirectConversationSchema,
      current.socialDirectConversationSchema,
    );
    assertAppendOnly(
      "socialInboxSchema",
      committed.socialInboxSchema ?? [],
      current.socialInboxSchema ?? [],
    );
    assertAppendOnly(
      "socialGroupSchema",
      committed.socialGroupSchema ?? [],
      current.socialGroupSchema ?? [],
    );
    for (const [env, migrations] of Object.entries(committed.wrangler)) {
      assertAppendOnly(`wrangler.${env}`, migrations, current.wrangler[env] ?? []);
    }
    expect(
      current,
      "有新迁移：跑 UPDATE_DO_MIGRATIONS_SNAPSHOT=1 pnpm -F server test 追加快照",
    ).toEqual(committed);
  });
});
