/// <reference types="@cloudflare/vitest-pool-workers/types" />
// USER_DB 社交资料（ADR-0235 / SIGLA-1922）：资料五列 + 外链账号 + 社交偏好的约束，以及 `findPublicUserCards` 的真 SQL。
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";

import {
  createD1UserRepository,
  findFollowListUsers,
  findPublicUserCards,
  getUserByUsername,
  requireFollowParticipants,
} from "@sigla/users/server";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- Cloudflare 测试 binding 的纯类型扩展，不生成运行时 namespace
  namespace Cloudflare {
    interface Env {
      USER_TEST_MIGRATIONS: D1Migration[];
    }
  }
}

const AT = "2026-11-03T00:00:00.000Z";
const db = () => env.USER_DB;
const noCounts = { countsOf: async () => new Map() };
const repo = () => createD1UserRepository(db(), (key) => `https://media.test/${key}`, noCounts);

function wallet(n: number): string {
  return "0x" + n.toString(16).padStart(40, "0");
}

async function insertUser(userId: string, n: number, avatarKey = "default", username?: string) {
  await db()
    .prepare(
      "INSERT INTO users (user_id, wallet_address, display_name, avatar_key, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(userId, wallet(n), `Name ${userId}`, avatarKey, AT, AT)
    .run();
  if (username) {
    await db()
      .prepare("INSERT INTO username_registry (username, user_id, acquired_at) VALUES (?, ?, ?)")
      .bind(username, userId, AT)
      .run();
  }
}

async function run(sql: string, ...values: unknown[]) {
  return db()
    .prepare(sql)
    .bind(...values)
    .run();
}

beforeAll(async () => {
  await applyD1Migrations(db(), env.USER_TEST_MIGRATIONS);
  await insertUser("member", 1, "preset_02", "member");
});

describe("users 社交资料列", () => {
  it("新用户取默认值", async () => {
    const row = await db()
      .prepare(
        "SELECT avatar_kind, avatar_key, badge, bio, deactivated_at FROM users WHERE user_id = 'member'",
      )
      .first();
    expect(row).toEqual({
      avatar_kind: "preset",
      avatar_key: "preset_02",
      badge: "none",
      bio: null,
      deactivated_at: null,
    });
  });

  it("资料列的 CHECK 生效", async () => {
    await expect(
      run("UPDATE users SET bio = ? WHERE user_id = 'member'", "x".repeat(161)),
    ).rejects.toThrow(/CHECK/);
    await expect(run("UPDATE users SET bio = '' WHERE user_id = 'member'")).rejects.toThrow(
      /CHECK/,
    );
    await expect(
      run("UPDATE users SET avatar_kind = 'gif' WHERE user_id = 'member'"),
    ).rejects.toThrow(/CHECK/);
    await expect(run("UPDATE users SET badge = 'gold' WHERE user_id = 'member'")).rejects.toThrow(
      /CHECK/,
    );
  });
});

describe("user_external_accounts / user_settings", () => {
  it("外链账号一个 provider 一行，未知 provider 与空 handle 被拒", async () => {
    const insert = (provider: string, handle: string) =>
      run(
        "INSERT INTO user_external_accounts (user_id, provider, handle, created_at) VALUES ('member', ?, ?, ?)",
        provider,
        handle,
        AT,
      );
    await expect(insert("x", "sigla")).resolves.toBeDefined();
    await expect(insert("x", "other")).rejects.toThrow(/UNIQUE|PRIMARY KEY/);
    await expect(insert("myspace", "sigla")).rejects.toThrow(/CHECK/);
    await expect(insert("telegram", "")).rejects.toThrow(/CHECK/);
  });

  it("user_settings 只剩交易表现与可发现开关；社交偏好两列已迁 SOCIAL_DB", async () => {
    await run("INSERT INTO user_settings (user_id, updated_at) VALUES ('member', ?)", AT);
    expect(
      await db()
        .prepare(
          "SELECT show_trading_stats, discoverable FROM user_settings WHERE user_id = 'member'",
        )
        .first(),
    ).toEqual({ show_trading_stats: 1, discoverable: 1 });
    await expect(
      run("UPDATE user_settings SET discoverable = 2 WHERE user_id = 'member'"),
    ).rejects.toThrow(/CHECK/);
    // 迁移删掉的旧列：私信策略 / 群邀请策略只能经 SOCIAL_DB 的社交设置读写（SIGLA-2133）。
    await expect(
      db().prepare("SELECT dm_policy FROM user_settings WHERE user_id = 'member'").first(),
    ).rejects.toThrow(/no such column/);
    await expect(
      db()
        .prepare("SELECT group_invite_policy FROM user_settings WHERE user_id = 'member'")
        .first(),
    ).rejects.toThrow(/no such column/);
    await expect(
      run("INSERT INTO user_settings (user_id, updated_at) VALUES ('nobody', ?)", AT),
    ).rejects.toThrow(/FOREIGN KEY/);
  });
});

describe("findPublicUserCards", () => {
  it("注销墓碑同时隐藏既有公开资料与关注列表中的资料", async () => {
    await insertUser("active-peer", 900, "default", "activepeer");
    await insertUser("hidden-peer", 901, "preset_01", "hiddenpeer");
    await run("UPDATE users SET deactivated_at = ? WHERE user_id = 'hidden-peer'", AT);
    await expect(getUserByUsername(repo(), "hiddenpeer")).rejects.toThrow("USER_NOT_FOUND");
    expect(await repo().findUser("hidden-peer")).toBeNull();
    // 关注列表对端（SOCIAL_DB 的边）经 users 换资料：已注销的不出现，也不能再参与关注。
    expect([...(await findFollowListUsers(repo(), ["active-peer", "hidden-peer"])).keys()]).toEqual(
      ["active-peer"],
    );
    await expect(requireFollowParticipants(repo(), "hidden-peer", "active-peer")).rejects.toThrow(
      "USER_NOT_FOUND",
    );
  });

  it("带出当前用户名、徽章与头像；已注销用户资料隐藏；未命名用户 username 为 null", async () => {
    await insertUser("named", 2, "default", "named");
    await insertUser("unnamed", 3);
    await insertUser("deactivated", 4, "preset_01", "deactivated");
    await run(
      "UPDATE users SET badge = 'verified', avatar_kind = 'upload', avatar_key = 'avatars/named/1.webp' WHERE user_id = 'named'",
    );
    await run("UPDATE users SET deactivated_at = ? WHERE user_id = 'deactivated'", AT);

    const cards = await findPublicUserCards(repo(), ["named", "unnamed", "deactivated", "missing"]);
    expect(cards).toEqual([
      {
        userId: "named",
        username: "named",
        displayName: "Name named",
        avatarKind: "upload",
        avatarKey: "avatars/named/1.webp",
        badge: "verified",
        deactivated: false,
      },
      {
        userId: "unnamed",
        username: null,
        displayName: "Name unnamed",
        avatarKind: "preset",
        avatarKey: "default",
        badge: "none",
        deactivated: false,
      },
      {
        userId: "deactivated",
        username: null,
        displayName: null,
        avatarKind: "preset",
        avatarKey: "default",
        badge: "none",
        deactivated: true,
      },
    ]);
  });

  it("超过 D1 单语句 100 个参数时分块，结果不丢", async () => {
    const ids = Array.from({ length: 230 }, (_, i) => `bulk-${String(i).padStart(3, "0")}`);
    for (const [i, userId] of ids.entries()) await insertUser(userId, 1000 + i);
    const cards = await findPublicUserCards(repo(), ids);
    expect(cards.map((card) => card.userId)).toEqual(ids);
  });
});
