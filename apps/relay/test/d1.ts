import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const migrationsDir = fileURLToPath(
  new URL("../migrations", import.meta.url).href,
);

/**
 * 按 `wrangler d1 migrations apply` 的顺序（文件名升序）把已提交迁移套到测试库。
 * 测试库每次全新创建，所以不记录 d1_migrations 表。
 */
export async function applyMigrations<Statement>(d1: {
  prepare(query: string): Statement;
  batch(statements: Statement[]): Promise<unknown>;
}) {
  const files = readdirSync(migrationsDir)
    .filter((name) => name.endsWith(".sql"))
    .sort();
  for (const file of files) {
    const statements = readFileSync(join(migrationsDir, file), "utf8")
      .split("--> statement-breakpoint")
      .map((statement) => statement.trim())
      .filter(Boolean);
    await d1.batch(statements.map((statement) => d1.prepare(statement)));
  }
}
