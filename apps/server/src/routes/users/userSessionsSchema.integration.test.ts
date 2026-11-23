/// <reference types="@cloudflare/vitest-pool-workers/types" />
// USER_DB 会话的约束（SIGLA-1927）：user_sessions 以 session_id 为主键、access / refresh token hash 非空唯一（ADR-0249）；
// bot 连接租约表已删（SIGLA-1906，ADR-0310）；users 只以 avatar_kind + avatar_key 存头像。
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";

import { createD1UserRepository } from "@sigla/users/server";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- Cloudflare 测试 binding 的纯类型扩展，不生成运行时 namespace
  namespace Cloudflare {
    interface Env {
      USER_TEST_MIGRATIONS: D1Migration[];
    }
  }
}

const AT = "2026-11-03T00:00:00.000Z";
const LATER = "2099-01-01T00:00:00.000Z";
const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);
const db = () => env.USER_DB;

async function run(sql: string, ...values: unknown[]) {
  return db()
    .prepare(sql)
    .bind(...values)
    .run();
}

function insertSession(
  sessionId: string | null,
  accessHash: string,
  refreshHash: string = accessHash.replace(/./g, (c) => (c === "a" ? "c" : "d")),
) {
  return run(
    "INSERT INTO user_sessions (session_id, access_token_hash, access_expires_at, refresh_token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?, 'u1', ?, ?)",
    sessionId,
    accessHash,
    LATER,
    refreshHash,
    AT,
    LATER,
  );
}

beforeAll(async () => {
  await applyD1Migrations(db(), env.USER_TEST_MIGRATIONS);
  await run(
    "INSERT INTO users (user_id, wallet_address, created_at, updated_at) VALUES ('u1', ?, ?, ?)",
    "0x" + "1".repeat(40),
    AT,
    AT,
  );
  await insertSession("s1", HASH_A);
});

describe("user_sessions", () => {
  it("session_id 是主键，access / refresh token hash 都非空唯一", async () => {
    const columns = await db()
      .prepare("SELECT name, pk, \"notnull\" AS not_null FROM pragma_table_info('user_sessions')")
      .all<{ name: string; pk: number; not_null: number }>();
    const byName = Object.fromEntries(columns.results.map((c) => [c.name, c]));
    expect(byName["session_id"]).toMatchObject({ pk: 1, not_null: 1 });
    expect(byName["access_token_hash"]).toMatchObject({ pk: 0, not_null: 1 });
    expect(byName["refresh_token_hash"]).toMatchObject({ pk: 0, not_null: 1 });
    expect(byName["token_hash"]).toBeUndefined();
    await expect(insertSession("s-dup", HASH_A, "e".repeat(64))).rejects.toThrow(/UNIQUE/);
    await expect(insertSession("s-dup-refresh", "f".repeat(64), "c".repeat(64))).rejects.toThrow(
      /UNIQUE/,
    );
    await expect(insertSession(null, HASH_B)).rejects.toThrow(/NOT NULL/);
  });
});

describe("bot 连接租约", () => {
  it("租约表已删（SIGLA-1906：撤销改推送，不再续租）", async () => {
    expect(
      await db()
        .prepare("SELECT name FROM sqlite_master WHERE name LIKE 'user_session_connections%'")
        .all(),
    ).toMatchObject({ results: [] });
  });
});

describe("users 头像", () => {
  it("头像只存 avatar_kind / avatar_key", async () => {
    const columns = await db()
      .prepare(
        "SELECT name FROM pragma_table_info('users') WHERE name LIKE 'avatar%' ORDER BY name",
      )
      .all<{ name: string }>();
    expect(columns.results.map((c) => c.name)).toEqual(["avatar_key", "avatar_kind"]);
  });

  it("资料读写走 avatar_kind + avatar_key，接口以 avatar 联合呈现", async () => {
    const repo = createD1UserRepository(db(), (key) => `https://media.test/${key}`, {
      countsOf: async () => new Map(),
    });
    expect((await repo.findUser("u1"))?.avatar).toEqual({ kind: "preset", id: "default" });

    expect(await repo.replaceAvatar("u1", "avatars/u1/1.webp", AT)).toBeNull();
    expect(
      await db().prepare("SELECT avatar_kind, avatar_key FROM users WHERE user_id = 'u1'").first(),
    ).toEqual({ avatar_kind: "upload", avatar_key: "avatars/u1/1.webp" });
    expect((await repo.findUser("u1"))?.avatar).toEqual({
      kind: "upload",
      url: "https://media.test/avatars/u1/1.webp",
    });

    // 换头像返回被替换的旧 key；回默认也返回旧 key。
    expect(await repo.replaceAvatar("u1", "avatars/u1/2.webp", AT)).toBe("avatars/u1/1.webp");
    expect(await repo.replaceAvatar("u1", null, AT)).toBe("avatars/u1/2.webp");
    expect(await repo.replaceAvatar("u1", null, AT)).toBeNull();
    expect((await repo.findUser("u1"))?.avatar).toEqual({ kind: "preset", id: "default" });
  });
});
