// grep 闸（ADR-0235 决策 11）：social 不写任何 USER_DB SQL——公开用户资料只经 `@sigla/users/server` 的
// `findPublicUserCards` 取 `PublicUserCard`。`user_follows` 是 SOCIAL_DB 自有的社交图表，不在禁止之列。
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SELF = fileURLToPath(import.meta.url);

/** USER_DB 的表（apps/server/migrations/users）。新增 USER_DB 表时在这里补一行。 */
const USER_DB_TABLES = [
  "users",
  "login_challenges",
  "user_sessions",
  "username_registry",
  "user_favorites",
  "user_favorite_operations",
  "user_login_devices",
  "user_login_clock",
  "user_external_accounts",
  "user_settings",
];
const USER_DB_SQL = new RegExp(
  String.raw`\b(?:FROM|JOIN|INTO|UPDATE|TABLE)\s+(?:${USER_DB_TABLES.join("|")})\b`,
  "i",
);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.name.endsWith(".ts") && full !== SELF ? [full] : [];
  });
}

describe("social 不碰 USER_DB", () => {
  it("源码里没有任何针对 USER_DB 表的 SQL", () => {
    const offenders = sourceFiles(SRC).filter((file) =>
      USER_DB_SQL.test(readFileSync(file, "utf8")),
    );
    expect(offenders.map((file) => path.relative(SRC, file))).toEqual([]);
  });

  it("闸本身能抓到违规写法", () => {
    expect(USER_DB_SQL.test("SELECT u.user_id FROM users u")).toBe(true);
    expect(USER_DB_SQL.test("LEFT JOIN username_registry n ON")).toBe(true);
    expect(USER_DB_SQL.test("INSERT INTO user_follows (follower_id)")).toBe(false);
  });
});
