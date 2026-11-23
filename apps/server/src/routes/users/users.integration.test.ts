import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createD1UserRepository,
  hashUserSecret,
  maintainUserData,
  type UserProfile,
} from "@sigla/users/server";

import { createServerApp } from "../../app";
import type { Env } from "../../bindings";
import { r2AvatarStore } from "./avatarStorage";
import { followCountSource } from "./followCounts";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- Cloudflare 测试 binding 的纯类型扩展
  namespace Cloudflare {
    interface Env {
      USER_TEST_MIGRATIONS: D1Migration[];
      SOCIAL_TEST_MIGRATIONS: D1Migration[];
    }
  }
}
interface Challenge {
  challengeId: string;
  message: string;
  expiresAt: string;
}
interface Login {
  accessToken: string;
  accessTokenExpiresAt: string;
  refreshToken: string;
  sessionExpiresAt: string;
  user: UserProfile;
}
interface Page {
  items: { user: UserProfile; followedAt: string }[];
  nextCursor: string | null;
}
const initialTime = Date.parse("2026-10-22T08:00:00.000Z");
const day = 86_400_000;
let now = initialTime;
const app = createServerApp({ now: () => now });
const permit = { limit: vi.fn(async () => ({ success: true })) };
const runtime: Env = {
  ...env,
  USER_AUTH_ORIGIN: "http://localhost:8787",
  USER_AUTH_CHAIN_ID: "31337",
  USER_LIMIT_5: permit,
  USER_LIMIT_10: permit,
  USER_LIMIT_30: permit,
  USER_LIMIT_60: permit,
  USER_LIMIT_120: permit,
};

function request(
  path: string,
  method = "GET",
  body?: unknown,
  token?: string,
  override: Env = runtime,
) {
  return app.request(
    "/api/user/v1" + path,
    {
      method,
      headers: {
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(token ? { Authorization: "Bearer " + token } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    override,
  );
}
async function challenge(account = privateKeyToAccount(generatePrivateKey())) {
  const response = await request("/auth/challenges", "POST", { walletAddress: account.address });
  expect(response.status).toBe(201);
  const value = await response.json<Challenge>();
  return {
    account,
    value,
    input: {
      challengeId: value.challengeId,
      signature: await account.signMessage({ message: value.message }),
    },
  };
}
async function login(account = privateKeyToAccount(generatePrivateKey())) {
  const proof = await challenge(account);
  const response = await request("/auth/session", "POST", proof.input);
  expect(response.status).toBe(200);
  return response.json<Login>();
}
/** 时间跳过 access token 寿命（1 小时）后，用 refresh token 换一对新的（ADR-0249）。 */
async function refreshed<T extends Login>(session: T): Promise<T> {
  const response = await request("/auth/refresh", "POST", { refreshToken: session.refreshToken });
  expect(response.status).toBe(200);
  return { ...session, ...(await response.json<Login>()) };
}
async function named(name: string) {
  const session = await login();
  const response = await request("/me/username", "PUT", { username: name }, session.accessToken);
  expect(response.status).toBe(200);
  return { ...session, user: await response.json<UserProfile>() };
}
async function count(table: string, db: D1Database = env.USER_DB) {
  const result = await db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).first<{
    count: number;
  }>();
  return result?.count;
}
/** 关注图在 SOCIAL_DB（SIGLA-1933）。 */
const followCount = () => count("user_follows", env.SOCIAL_DB);
beforeEach(async () => {
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  now = initialTime;
  permit.limit.mockClear();
  await applyD1Migrations(env.USER_DB, env.USER_TEST_MIGRATIONS);
  await applyD1Migrations(env.SOCIAL_DB, env.SOCIAL_TEST_MIGRATIONS);
  await env.SOCIAL_DB.batch(
    ["user_blocks", "user_follows", "user_social_counters"].map((table) =>
      env.SOCIAL_DB.prepare(`DELETE FROM ${table}`),
    ),
  );
  await env.USER_DB.batch(
    ["user_settings", "username_registry", "user_sessions", "login_challenges", "users"].map(
      (table) => env.USER_DB.prepare(`DELETE FROM ${table}`),
    ),
  );
});

afterEach(() => vi.restoreAllMocks());

describe("user authentication on D1", () => {
  it("rolls back new user creation when session insertion fails", async () => {
    const existing = await login();
    const proof = await challenge();
    const repo = createD1UserRepository(
      env.USER_DB.withSession("first-primary"),
      (key) => `https://media.test/${key}`,
      followCountSource(env),
    );
    await expect(
      repo.exchangeLogin({
        challengeId: proof.value.challengeId,
        newUserId: crypto.randomUUID(),
        accessTokenHash: await hashUserSecret(existing.accessToken),
        accessExpiresAt: new Date(now + 3_600_000).toISOString(),
        refreshTokenHash: await hashUserSecret(existing.refreshToken),
        now: new Date(now).toISOString(),
        expiresAt: new Date(now + 30 * day).toISOString(),
      }),
    ).rejects.toThrow();
    expect(await count("users")).toBe(1);
    expect(await count("user_sessions")).toBe(1);
    expect(await count("login_challenges")).toBe(1);
    expect((await request("/auth/session", "POST", proof.input)).status).toBe(200);
  });
  it("consumes a challenge exactly once under concurrent exchange", async () => {
    const proof = await challenge();
    expect(await count("users")).toBe(0);
    const responses = await Promise.all([
      request("/auth/session", "POST", proof.input),
      request("/auth/session", "POST", proof.input),
    ]);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 401]);
    expect(await count("user_sessions")).toBe(1);
    expect(await count("users")).toBe(1);
    expect(await count("login_challenges")).toBe(0);
    const success = responses.find((r) => r.status === 200);
    if (!success) throw new Error("Expected successful login");
    const session = await success.json<Login>();
    expect(session.user.username).toBeNull();
    const stored = await env.USER_DB.prepare("SELECT access_token_hash FROM user_sessions").first<{
      access_token_hash: string;
    }>();
    expect(stored?.access_token_hash).toBe(await hashUserSecret(session.accessToken));
    expect((await request("/me", "GET", undefined, session.accessToken)).status).toBe(200);
    expect((await request("/users/" + session.user.userId)).status).toBe(404);
  });
  it("concurrent devices share one immutable user and have separate sessions", async () => {
    const account = privateKeyToAccount(generatePrivateKey());
    const [a, b] = await Promise.all([login(account), login(account)]);
    expect(a.user.userId).toBe(b.user.userId);
    expect(a.accessToken).not.toBe(b.accessToken);
    expect(await count("users")).toBe(1);
    expect(await count("user_sessions")).toBe(2);
    const deniedWrites = {
      ...runtime,
      USER_LIMIT_60: { limit: vi.fn(async () => ({ success: false })) },
    };
    for (let i = 0; i < 2; i++)
      expect(
        (await request("/auth/session", "DELETE", undefined, a.accessToken, deniedWrites)).status,
      ).toBe(204);
    expect(deniedWrites.USER_LIMIT_60.limit).not.toHaveBeenCalled();
    expect((await request("/me", "GET", undefined, a.accessToken)).status).toBe(401);
    expect((await request("/me", "GET", undefined, b.accessToken)).status).toBe(200);
    const c = await login(account);
    expect((await request("/auth/sessions", "DELETE", undefined, b.accessToken)).status).toBe(204);
    expect((await request("/me", "GET", undefined, c.accessToken)).status).toBe(401);
    expect((await request("/auth/sessions", "DELETE", undefined, b.accessToken)).status).toBe(401);
    expect((await request("/auth/session", "DELETE")).status).toBe(401);
  });
  it("rejects invalid proof without consuming it and expires at the exact boundary", async () => {
    const proof = await challenge();
    const wrong = await privateKeyToAccount(generatePrivateKey()).signMessage({
      message: proof.value.message,
    });
    expect(
      await (await request("/auth/session", "POST", { ...proof.input, signature: wrong })).json(),
    ).toEqual({ error: "INVALID_SIGNATURE" });
    expect(await count("login_challenges")).toBe(1);
    now += 300_000;
    expect(await (await request("/auth/session", "POST", proof.input)).json()).toEqual({
      error: "CHALLENGE_INVALID",
    });
    expect(await count("users")).toBe(0);
    const session = await login();
    now += 30 * day;
    expect((await request("/me", "GET", undefined, session.accessToken)).status).toBe(401);
    expect((await request("/auth/session", "DELETE", undefined, session.accessToken)).status).toBe(
      204,
    );
  });
});

describe("profile bio and public trading stats (ADR-0247)", () => {
  const patch = (token: string, body: unknown) => request("/me", "PATCH", body, token);
  const publicProfileOf = async (name: string) =>
    (await request(`/users/by-username/${name}`)).json<Record<string, unknown>>();

  it("bio: out-of-range rejected, empty string stored as NULL", async () => {
    const a = await named("alice");
    expect((await patch(a.accessToken, { bio: "x".repeat(161) })).status).toBe(400);
    expect((await patch(a.accessToken, { bio: "字".repeat(160) })).status).toBe(200);
    const saved = await patch(a.accessToken, { bio: "  hello " });
    expect((await saved.json<UserProfile>()).bio).toBe("hello");
    const cleared = await patch(a.accessToken, { bio: "" });
    expect((await cleared.json<UserProfile>()).bio).toBeNull();
    await patch(a.accessToken, { bio: "  trimmed  " });
    const trimmed = await patch(a.accessToken, { bio: "   " });
    expect((await trimmed.json<UserProfile>()).bio).toBeNull();
    const row = await env.USER_DB.prepare("SELECT bio FROM users WHERE user_id = ?")
      .bind(a.user.userId)
      .first();
    expect(row).toEqual({ bio: null });
  });

  it("own profile always carries address and the current switch value", async () => {
    const a = await named("alice");
    const initial = await (
      await request("/me", "GET", undefined, a.accessToken)
    ).json<UserProfile>();
    expect(initial.showTradingStats).toBe(true);
    expect(initial.discoverable).toBe(true);
    expect(initial.walletAddress).toMatch(/^0x[0-9a-f]{40}$/);
    await patch(a.accessToken, { showTradingStats: false });
    const off = await (await request("/me", "GET", undefined, a.accessToken)).json<UserProfile>();
    expect(off.showTradingStats).toBe(false);
    expect(off.walletAddress).toBe(initial.walletAddress);
  });

  it("discoverable 可单独关闭，改另一个开关不会把它写回默认", async () => {
    const a = await named("alice");
    const hidden = await (await patch(a.accessToken, { discoverable: false })).json<UserProfile>();
    expect(hidden.discoverable).toBe(false);
    // 先关公开交易表现再开：可被发现仍是关着的（列各自独立）。
    await patch(a.accessToken, { showTradingStats: false });
    const stillHidden = await (
      await request("/me", "GET", undefined, a.accessToken)
    ).json<UserProfile>();
    expect(stillHidden.discoverable).toBe(false);
    expect(stillHidden.showTradingStats).toBe(false);
    const reopened = await (await patch(a.accessToken, { discoverable: true })).json<UserProfile>();
    expect(reopened.discoverable).toBe(true);
    expect(reopened.showTradingStats).toBe(false);
  });

  it("public profile hides the address when off (guests included) and returns it when on", async () => {
    const a = await named("alice");
    const wallet = a.user.walletAddress;
    expect((await publicProfileOf("alice"))["walletAddress"]).toBe(wallet);
    await patch(a.accessToken, { showTradingStats: false });
    for (const body of [
      await publicProfileOf("alice"),
      await (await request(`/users/${a.user.userId}`)).json<Record<string, unknown>>(),
    ]) {
      expect(body).not.toHaveProperty("walletAddress");
      expect(JSON.stringify(body)).not.toContain(wallet);
    }
    await patch(a.accessToken, { showTradingStats: true });
    expect((await publicProfileOf("alice"))["walletAddress"]).toBe(wallet);
  });

  it("public profile carries bio and joinedAt", async () => {
    const a = await named("alice");
    await patch(a.accessToken, { bio: "perp trader" });
    const body = await publicProfileOf("alice");
    expect(body["bio"]).toBe("perp trader");
    expect(body["joinedAt"]).toBe(a.user.createdAt);
  });
});

describe("address identity lookup (ADR-0251)", () => {
  const patch = (token: string, body: unknown) => request("/me", "PATCH", body, token);
  const lookup = (address: string, token?: string) =>
    request(`/users/by-address/${address}`, "GET", undefined, token);

  it("returns the public profile for a named user with public trading stats, case-insensitively", async () => {
    const a = await named("alice");
    const response = await lookup(a.user.walletAddress.toUpperCase().replace(/^0X/, "0x"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      userId: a.user.userId,
      username: "alice",
      displayName: null,
      avatar: { kind: "preset", id: "default" },
      followerCount: 0,
      followingCount: 0,
      bio: null,
      joinedAt: a.user.createdAt,
      walletAddress: a.user.walletAddress,
    });
  });

  it("returns the same null body for private stats and non-Sigla addresses", async () => {
    const a = await named("alice");
    await patch(a.accessToken, { showTradingStats: false });
    const privateResponse = await lookup(a.user.walletAddress);
    const strangerResponse = await lookup("0x" + "ab".repeat(20));
    const privateBody = await privateResponse.text();
    const strangerBody = await strangerResponse.text();
    expect(privateResponse.status).toBe(200);
    expect(strangerResponse.status).toBe(200);
    expect(privateBody).toBe("null");
    expect(strangerBody).toBe("null");
    expect(privateBody).toBe(strangerBody);
  });

  it("returns null for unnamed, deactivated, and missing addresses", async () => {
    const unnamed = await login();
    expect(await (await lookup(unnamed.user.walletAddress)).json()).toBeNull();
    const gone = await named("gone");
    await env.USER_DB.prepare("UPDATE users SET deactivated_at = ? WHERE user_id = ?")
      .bind(new Date(now).toISOString(), gone.user.userId)
      .run();
    expect(await (await lookup(gone.user.walletAddress)).json()).toBeNull();
  });

  it("rejects address fragments and malformed addresses before touching the database", async () => {
    for (const address of ["0x9893", "alice", "0x" + "g".repeat(40), "0x" + "a".repeat(39)]) {
      const response = await lookup(address);
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "VALIDATION_ERROR" });
    }
  });

  it("rate limits by IP and by session independently", async () => {
    const a = await named("alice");
    const ipLimited: Env = {
      ...runtime,
      USER_LIMIT_30: {
        limit: vi.fn(async ({ key }) => ({ success: !key.startsWith("trader-address-ip:") })),
      },
    };
    expect(
      (
        await request(
          `/users/by-address/${a.user.walletAddress}`,
          "GET",
          undefined,
          undefined,
          ipLimited,
        )
      ).status,
    ).toBe(429);

    const sessionLimited: Env = {
      ...runtime,
      USER_LIMIT_30: {
        limit: vi.fn(async ({ key }) => ({
          success: !key.startsWith("trader-address-session:"),
        })),
      },
    };
    expect(
      (
        await request(
          `/users/by-address/${a.user.walletAddress}`,
          "GET",
          undefined,
          undefined,
          sessionLimited,
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await request(
          `/users/by-address/${a.user.walletAddress}`,
          "GET",
          undefined,
          a.accessToken,
          sessionLimited,
        )
      ).status,
    ).toBe(429);
  });
});

describe("usernames and public profiles on D1", () => {
  it("serves every public read with missing or invalid SIWE configuration", async () => {
    const a = await named("alice");
    // 关注列表读 SOCIAL_DB（SIGLA-1933）：公开读面需要 USER_DB + SOCIAL_DB，不需要 SIWE 配置。
    const publicRuntime: Env = {
      USER_DB: env.USER_DB,
      SOCIAL_DB: env.SOCIAL_DB,
      USER_LIMIT_120: permit,
    };
    for (const bindings of [
      publicRuntime,
      { ...runtime, USER_AUTH_ORIGIN: "not-an-origin" },
      { ...runtime, USER_AUTH_CHAIN_ID: "invalid" },
    ]) {
      for (const path of [
        "/users/by-username/alice",
        "/users/" + a.user.userId,
        "/users/" + a.user.userId + "/followers",
        "/users/" + a.user.userId + "/following",
      ])
        expect((await request(path, "GET", undefined, undefined, bindings)).status).toBe(200);
      expect((await request("/me", "GET", undefined, a.accessToken, bindings)).status).toBe(503);
    }
    const missing = await request(
      "/users/" + crypto.randomUUID(),
      "GET",
      undefined,
      undefined,
      publicRuntime,
    );
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "USER_NOT_FOUND" });
  });
  it("applies cooldown inside the transaction for two concurrent renames by one user", async () => {
    let a = await named("alice");
    now += 14 * day;
    a = await refreshed(a);
    const results = await Promise.all(
      ["alice2", "alice3"].map((username) =>
        request("/me/username", "PUT", { username }, a.accessToken),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const failed = results.find((r) => r.status === 409);
    expect(await failed?.json()).toEqual({
      error: "USERNAME_COOLDOWN",
      retryAt: new Date(now + 14 * day).toISOString(),
    });
    expect(await count("username_registry")).toBe(2);
  });
  it("resolves concurrent claims atomically and preserves the losing user's current name", async () => {
    const named2 = await Promise.all([named("alice"), named("bravo")]);
    now += 14 * day;
    const sessions = await Promise.all(named2.map((session) => refreshed(session)));
    const responses = await Promise.all(
      sessions.map((session) =>
        request("/me/username", "PUT", { username: "Winner" }, session.accessToken),
      ),
    );
    expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
    const rows = await env.USER_DB.prepare(
      "SELECT username FROM username_registry WHERE held_until IS NULL ORDER BY username",
    ).all<{ username: string }>();
    expect(rows.results).toHaveLength(2);
    expect(rows.results.some((r) => r.username === "winner")).toBe(true);
    const holds = await env.USER_DB.prepare(
      "SELECT username FROM username_registry WHERE held_until IS NOT NULL",
    ).all();
    expect(holds.results).toHaveLength(1);
  });
  it("enforces cooldown, holds old names, allows owner reclaim and expires holds", async () => {
    let a = await named("Alice");
    expect(a.user.username).toBe("alice");
    expect(
      (await request("/me/username", "PUT", { username: "ALICE" }, a.accessToken)).status,
    ).toBe(200);
    const cooldown = await request("/me/username", "PUT", { username: "alice2" }, a.accessToken);
    expect(cooldown.status).toBe(409);
    expect(await cooldown.json()).toEqual({
      error: "USERNAME_COOLDOWN",
      retryAt: new Date(initialTime + 14 * day).toISOString(),
    });
    now += 14 * day;
    a = await refreshed(a);
    expect(
      (await request("/me/username", "PUT", { username: "alice2" }, a.accessToken)).status,
    ).toBe(200);
    expect((await request("/users/by-username/alice")).status).toBe(404);
    const b = await login();
    expect(
      (await request("/me/username", "PUT", { username: "alice" }, b.accessToken)).status,
    ).toBe(409);
    expect(
      await (
        await request("/usernames/alice/availability", "GET", undefined, a.accessToken)
      ).json(),
    ).toEqual({ username: "alice", available: true });
    now += 14 * day;
    a = await refreshed(a);
    expect(
      (await request("/me/username", "PUT", { username: "alice" }, a.accessToken)).status,
    ).toBe(200);
    now += 30 * day;
    const c = await login();
    expect(
      (await request("/me/username", "PUT", { username: "alice2" }, c.accessToken)).status,
    ).toBe(200);
  });
  it("updates only requested fields; public profile exposes the wallet only while trading stats are public", async () => {
    const a = await named("alice");
    expect(
      (await request("/me", "PATCH", { displayName: "😀".repeat(40) }, a.accessToken)).status,
    ).toBe(200);
    const patched = await (
      await request("/me", "GET", undefined, a.accessToken)
    ).json<UserProfile>();
    expect(patched.displayName).toBe("😀".repeat(40));
    expect(patched.avatar).toEqual({ kind: "preset", id: "default" });
    expect(patched).not.toHaveProperty("avatarId");
    const response = await request("/users/by-username/ALICE");
    const profile = await response.json<Record<string, unknown>>();
    expect(Object.keys(profile).sort()).toEqual([
      "avatar",
      "bio",
      "displayName",
      "followerCount",
      "followingCount",
      "joinedAt",
      "userId",
      "username",
      "walletAddress",
    ]);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    for (const body of [
      { displayName: " x" },
      { displayName: "a\u200bb" },
      { avatarId: "default" },
      { walletAddress: "ignored" },
      {},
      { userId: a.user.userId },
    ])
      expect((await request("/me", "PATCH", body, a.accessToken)).status).toBe(400);
    expect(
      (await request("/me/username", "PUT", { username: "support" }, (await login()).accessToken))
        .status,
    ).toBe(409);
    expect(
      (
        await (
          await request("/me", "PATCH", { displayName: null }, a.accessToken)
        ).json<UserProfile>()
      ).displayName,
    ).toBeNull();
  });
});

describe("block", () => {
  it("屏蔽先落记录再清双向关注，幂等，取消屏蔽不恢复关注", async () => {
    const a = await named("alice");
    const b = await named("bravo");
    const toB = "/me/blocks/" + b.user.userId;
    const toA = "/me/blocks/" + a.user.userId;
    await request("/me/following/" + b.user.userId, "PUT", undefined, a.accessToken);
    await request("/me/following/" + a.user.userId, "PUT", undefined, b.accessToken);
    expect((await request(toB, "PUT")).status).toBe(401);
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await (await request(toB, "PUT", undefined, a.accessToken)).json()).toEqual({
        userId: b.user.userId,
        isBlocked: true,
      });
    }
    expect(await followCount()).toBe(0);
    expect(await (await request("/users/" + a.user.userId)).json()).toMatchObject({
      followerCount: 0,
      followingCount: 0,
    });
    // 被屏蔽方读自己对屏蔽者的状态恒为 false，不泄露被屏蔽。
    expect(await (await request(toA, "GET", undefined, b.accessToken)).json()).toEqual({
      userId: a.user.userId,
      isBlocked: false,
    });
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await (await request(toB, "DELETE", undefined, a.accessToken)).json()).toEqual({
        userId: b.user.userId,
        isBlocked: false,
      });
    }
    expect(await followCount()).toBe(0);
  });

  it("任一方向屏蔽都不能关注（通用 FOLLOW_UNAVAILABLE），取消关注不受限", async () => {
    const a = await named("alice");
    const b = await named("bravo");
    await request("/me/blocks/" + b.user.userId, "PUT", undefined, a.accessToken);
    for (const [token, peer] of [
      [a.accessToken, b.user.userId],
      [b.accessToken, a.user.userId],
    ] as const) {
      const response = await request("/me/following/" + peer, "PUT", undefined, token);
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: "FOLLOW_UNAVAILABLE" });
      expect((await request("/me/following/" + peer, "DELETE", undefined, token)).status).toBe(200);
    }
    await request("/me/blocks/" + b.user.userId, "DELETE", undefined, a.accessToken);
    expect(
      (await request("/me/following/" + b.user.userId, "PUT", undefined, a.accessToken)).status,
    ).toBe(200);
  });

  it("SOCIAL_DB 未绑定：关注与屏蔽读写、关注列表都 503，资料照常（计数为 0）", async () => {
    const a = await named("alice");
    const b = await named("bravo");
    const { SOCIAL_DB: _socialDb, ...unbound } = runtime;
    for (const path of ["/me/following/" + b.user.userId, "/me/blocks/" + b.user.userId])
      for (const method of ["GET", "PUT", "DELETE"])
        expect((await request(path, method, undefined, a.accessToken, unbound)).status).toBe(503);
    for (const direction of ["followers", "following"])
      expect(
        (
          await request(
            `/users/${a.user.userId}/${direction}`,
            "GET",
            undefined,
            undefined,
            unbound,
          )
        ).status,
      ).toBe(503);
    const profile = await request("/users/" + a.user.userId, "GET", undefined, undefined, unbound);
    expect(profile.status).toBe(200);
    expect(await profile.json()).toMatchObject({ followerCount: 0, followingCount: 0 });
  });

  it("屏蔽只回退真实存在的关注边的计数，第三人的计数不受影响", async () => {
    const a = await named("alice");
    const b = await named("bravo");
    const c = await named("charlie");
    await request("/me/following/" + b.user.userId, "PUT", undefined, a.accessToken);
    await request("/me/following/" + b.user.userId, "PUT", undefined, c.accessToken);
    await request("/me/following/" + a.user.userId, "PUT", undefined, c.accessToken);
    expect(await (await request("/users/" + b.user.userId)).json()).toMatchObject({
      followerCount: 2,
      followingCount: 0,
    });
    // b 屏蔽 a：只有 a→b 一条边，b 的粉丝 -1、a 的关注 -1；c 的两条关注不动。
    for (let attempt = 0; attempt < 2; attempt++)
      expect(
        (await request("/me/blocks/" + a.user.userId, "PUT", undefined, b.accessToken)).status,
      ).toBe(200);
    expect(await (await request("/users/" + b.user.userId)).json()).toMatchObject({
      followerCount: 1,
      followingCount: 0,
    });
    expect(await (await request("/users/" + a.user.userId)).json()).toMatchObject({
      followerCount: 1,
      followingCount: 0,
    });
    expect(await (await request("/users/" + c.user.userId)).json()).toMatchObject({
      followerCount: 0,
      followingCount: 2,
    });
    expect(await followCount()).toBe(2);
    expect(await count("user_follows", env.SOCIAL_DB)).toBe(2);
  });

  it("拒绝自我屏蔽 / 不存在或未命名的目标 / 带 body / 非法 id", async () => {
    const a = await named("alice");
    const unnamed = await login();
    const unknown = "00000000-0000-4000-8000-000000000000";
    const self = await request("/me/blocks/" + a.user.userId, "PUT", undefined, a.accessToken);
    expect([self.status, await self.json()]).toEqual([400, { error: "SELF_BLOCK" }]);
    expect((await request("/me/blocks/" + unknown, "PUT", undefined, a.accessToken)).status).toBe(
      404,
    );
    expect((await request("/me/blocks/not-a-uuid", "PUT", undefined, a.accessToken)).status).toBe(
      400,
    );
    const profile = await (
      await request("/me", "GET", undefined, unnamed.accessToken)
    ).json<UserProfile>();
    expect(
      (await request("/me/blocks/" + profile.userId, "PUT", undefined, a.accessToken)).status,
    ).toBe(404);
    expect((await request("/me/blocks/" + unknown, "POST", undefined, a.accessToken)).status).toBe(
      405,
    );
  });
});

describe("follow graph and transport", () => {
  it("keeps bodyless follows idempotent, session-owned and independent in each direction", async () => {
    // 关注图在 SOCIAL_DB（SIGLA-1933）：USER_DB 的旧表已被 0009 删掉。
    await expect(env.USER_DB.prepare("SELECT 1 FROM user_follows").first()).rejects.toThrow(
      /no such table/,
    );
    const a = await named("alice");
    const b = await named("bravo");
    const toA = "/me/following/" + a.user.userId;
    const toB = "/me/following/" + b.user.userId;
    expect((await request(toB, "PUT")).status).toBe(401);
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await (await request(toB, "PUT", undefined, a.accessToken)).json()).toEqual({
        userId: b.user.userId,
        isFollowing: true,
      });
    }
    expect(await (await request(toA, "PUT", undefined, b.accessToken)).json()).toEqual({
      userId: a.user.userId,
      isFollowing: true,
    });
    expect(await (await request("/users/" + a.user.userId)).json()).toMatchObject({
      followerCount: 1,
      followingCount: 1,
    });
    expect(await (await request("/users/" + b.user.userId)).json()).toMatchObject({
      followerCount: 1,
      followingCount: 1,
    });
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await (await request(toB, "DELETE", undefined, a.accessToken)).json()).toEqual({
        userId: b.user.userId,
        isFollowing: false,
      });
    }
    expect(await (await request(toA, "GET", undefined, b.accessToken)).json()).toEqual({
      userId: a.user.userId,
      isFollowing: true,
    });
    expect(await (await request("/users/" + a.user.userId)).json()).toMatchObject({
      followerCount: 1,
      followingCount: 0,
    });
    expect(await (await request("/users/" + b.user.userId)).json()).toMatchObject({
      followerCount: 0,
      followingCount: 1,
    });
  });
  it("rejects an address quota before persistence and emits only safe request metadata", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const account = privateKeyToAccount(generatePrivateKey());
    const denied = await request(
      "/auth/challenges",
      "POST",
      { walletAddress: account.address },
      undefined,
      {
        ...runtime,
        USER_LIMIT_5: { limit: async () => ({ success: false }) },
      },
    );
    expect(denied.status).toBe(429);
    expect(denied.headers.get("Retry-After")).toBe("60");
    expect(await count("login_challenges")).toBe(0);
    expect(await count("users")).toBe(0);
    const logs = info.mock.calls.flat().join(" ");
    expect(logs).toContain("user_api_request");
    expect(logs).toContain('"status":429');
    expect(logs).not.toContain(account.address);
    expect(logs).not.toContain(account.address.toLowerCase());
    expect(denied.headers.get("X-Request-Id")).toMatch(/^[a-f0-9]{32}$/);
  });
  it("uses stable IDs, idempotent writes and scoped keyset pagination on tied timestamps", async () => {
    const a = await named("alice");
    const peers = await Promise.all([named("bravo"), named("charlie"), named("delta")]);
    const unnamed = await login();
    expect(
      (await request("/me/following/" + a.user.userId, "PUT", undefined, unnamed.accessToken))
        .status,
    ).toBe(403);
    expect(
      (await request("/me/following/" + a.user.userId, "PUT", undefined, a.accessToken)).status,
    ).toBe(400);
    for (const peer of peers) {
      const path = "/me/following/" + peer.user.userId;
      expect((await request(path, "PUT", undefined, a.accessToken)).status).toBe(200);
      expect((await request(path, "PUT", undefined, a.accessToken)).status).toBe(200);
      expect(await (await request(path, "GET", undefined, a.accessToken)).json()).toEqual({
        userId: peer.user.userId,
        isFollowing: true,
      });
    }
    expect(await followCount()).toBe(3);
    const path = "/users/" + a.user.userId + "/following";
    const first = await (await request(path + "?limit=2")).json<Page>();
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).toBeTypeOf("string");
    const second = await (await request(path + "?limit=2&cursor=" + first.nextCursor)).json<Page>();
    expect(second.items).toHaveLength(1);
    expect(second.nextCursor).toBeNull();
    expect(new Set([...first.items, ...second.items].map((item) => item.user.userId)).size).toBe(3);
    expect(first.items.every((item) => !("walletAddress" in item.user))).toBe(true);
    expect(
      (await request("/users/" + a.user.userId + "/followers?cursor=" + first.nextCursor)).status,
    ).toBe(400);
    expect((await request(path + "?cursor=not_a_cursor")).status).toBe(400);
    expect((await request(path + "?limit=51")).status).toBe(400);
    const named0 = peers[0];
    if (!named0) throw new Error("Missing test peer");
    now += 14 * day;
    const peer = await refreshed(named0);
    const follower = await refreshed(a);
    expect(
      (await request("/me/username", "PUT", { username: "renamed" }, peer.accessToken)).status,
    ).toBe(200);
    const followers = await (
      await request("/users/" + peer.user.userId + "/followers")
    ).json<Page>();
    expect(followers.items[0]?.user.userId).toBe(a.user.userId);
    for (let i = 0; i < 2; i++)
      expect(
        (
          await request(
            "/me/following/" + peer.user.userId,
            "DELETE",
            undefined,
            follower.accessToken,
          )
        ).status,
      ).toBe(200);
    expect(await followCount()).toBe(2);
  });
  it("fails closed on missing config and returns bounded, non-cacheable transport errors", async () => {
    const { USER_DB: omitted, ...missingDb } = runtime;
    expect(omitted).toBeDefined();
    const unavailable = await request(
      "/auth/challenges",
      "POST",
      { walletAddress: privateKeyToAccount(generatePrivateKey()).address },
      undefined,
      missingDb,
    );
    expect(unavailable.status).toBe(503);
    const invalidMethod = await request("/me", "POST");
    expect(invalidMethod.status).toBe(405);
    expect(invalidMethod.headers.get("Allow")).toContain("PATCH");
    const wrongType = await app.request(
      "/api/user/v1/auth/challenges",
      { method: "POST", body: "{}" },
      runtime,
    );
    expect(wrongType.status).toBe(415);
    const tooLarge = await request("/auth/challenges", "POST", { walletAddress: "a".repeat(5000) });
    expect(tooLarge.status).toBe(413);
    const denied = await request("/me", "GET", undefined, undefined, {
      ...runtime,
      USER_LIMIT_120: { limit: async () => ({ success: false }) },
    });
    expect(denied.status).toBe(429);
    expect(denied.headers.get("Retry-After")).toBe("60");
    for (const response of [unavailable, invalidMethod, wrongType, tooLarge, denied])
      expect(response.headers.get("Cache-Control")).toBe("no-store");
    const preflight = await app.request(
      "/api/user/v1/me",
      {
        method: "OPTIONS",
        headers: {
          Origin: "http://localhost:7001",
          "Access-Control-Request-Method": "PATCH",
          "Access-Control-Request-Headers": "authorization,content-type",
        },
      },
      {},
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("Access-Control-Allow-Methods")).toContain("PATCH");
    expect(preflight.headers.get("Cache-Control")).toBe("no-store");
  });
  it("cleans expired credentials without removing users or active usernames", async () => {
    const a = await named("alice");
    await challenge();
    now += 14 * day;
    await request("/me/username", "PUT", { username: "alice2" }, a.accessToken);
    now += 90 * day; // mobile 会话按闲置过期 90 天到期（SIGLA-2066）
    await maintainUserData(env.USER_DB.withSession("first-primary"), now);
    expect(await count("login_challenges")).toBe(0);
    expect(await count("user_sessions")).toBe(0);
    expect(await count("username_registry")).toBe(1);
    expect(await count("users")).toBe(1);
  });
});

describe("头像上传（SIGLA-1935）", () => {
  const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const png = (size = 64) => {
    const bytes = new Uint8Array(size);
    bytes.set(PNG_MAGIC);
    return bytes;
  };
  const webp = () => new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 ");

  function avatarRequest(
    method: "POST" | "DELETE",
    token?: string,
    body?: BodyInit,
    type?: string,
  ) {
    return app.request(
      "/api/user/v1/me/avatar",
      {
        method,
        headers: {
          ...(type ? { "Content-Type": type } : {}),
          ...(token ? { Authorization: "Bearer " + token } : {}),
        },
        ...(body === undefined ? {} : { body }),
      },
      runtime,
    );
  }
  async function keys() {
    return (await env.USER_MEDIA.list({ prefix: "avatars/" })).objects.map((o) => o.key);
  }
  beforeEach(async () => {
    const existing = await keys();
    if (existing.length > 0) await env.USER_MEDIA.delete(existing);
  });

  it("合法图片：返回 upload 头像，URL 可公开 GET，换头像后旧对象被删", async () => {
    const a = await named("alice");
    // 100 KB：远超其余 JSON 端点的 4 KB 上限，证明头像路径单独放宽。
    const first = await avatarRequest("POST", a.accessToken, png(100_000), "image/png");
    expect(first.status).toBe(200);
    const profile = await first.json<UserProfile>();
    if (profile.avatar.kind !== "upload") throw new Error("expected upload avatar");
    const url = new URL(profile.avatar.url);
    expect(url.pathname).toMatch(new RegExp(`/avatars/${a.user.userId}/[0-9a-f-]{36}\\.png$`));
    // 本地公开读走 Worker 兜底路由；线上是 R2 自定义域。
    const served = await app.request(url.pathname, {}, runtime);
    expect(served.status).toBe(200);
    expect(served.headers.get("Cache-Control")).toContain("immutable");
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(png(100_000));
    const [firstKey] = await keys();

    const second = await avatarRequest("POST", a.accessToken, webp(), "application/octet-stream");
    expect(second.status).toBe(200);
    const after = await keys();
    expect(after).toHaveLength(1);
    expect(after[0]).not.toBe(firstKey);
    expect(after[0]).toMatch(/\.webp$/);

    // 公开主页也呈现上传头像，且不泄露 avatarId。
    const publicProfile = await (
      await request("/users/by-username/alice")
    ).json<Record<string, unknown>>();
    expect(publicProfile["avatar"]).toMatchObject({ kind: "upload" });
    expect(publicProfile).not.toHaveProperty("avatarId");
  });

  it("合法 JPG（Content-Type 声称 PNG）按魔数落成 .jpg，响应不含 avatarId", async () => {
    const a = await named("alice");
    const jpeg = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0, 16);
    const response = await avatarRequest("POST", a.accessToken, jpeg, "image/png");
    expect(response.status).toBe(200);
    const profile = await response.json<UserProfile>();
    if (profile.avatar.kind !== "upload") throw new Error("expected upload avatar");
    expect(new URL(profile.avatar.url).pathname).toMatch(
      new RegExp(`/avatars/${a.user.userId}/[0-9a-f-]{36}\\.jpg$`),
    );
    expect(profile).not.toHaveProperty("avatarId");
    const [key] = await keys();
    expect(key).toMatch(/\.jpg$/);
  });

  it("超 2 MB → 413；魔数不符（伪造 Content-Type）→ 415；未登录 → 401", async () => {
    const a = await named("alice");
    expect(
      (await avatarRequest("POST", a.accessToken, new Uint8Array(2 * 1024 * 1024 + 1), "image/png"))
        .status,
    ).toBe(413);
    const gif = new TextEncoder().encode("GIF89a-not-allowed");
    expect((await avatarRequest("POST", a.accessToken, gif, "image/png")).status).toBe(415);
    expect((await avatarRequest("POST", undefined, png(), "image/png")).status).toBe(401);
    expect(await keys()).toEqual([]);
  });

  it("DELETE 回默认并删对象，重复调用幂等", async () => {
    const a = await named("alice");
    await avatarRequest("POST", a.accessToken, png(), "image/png");
    expect(await keys()).toHaveLength(1);
    const removed = await avatarRequest("DELETE", a.accessToken);
    expect(removed.status).toBe(200);
    expect((await removed.json<UserProfile>()).avatar).toEqual({ kind: "preset", id: "default" });
    expect(await keys()).toEqual([]);
    expect((await avatarRequest("DELETE", a.accessToken)).status).toBe(200);
  });

  it("deleteAllFor 清掉该用户 avatars/<userId>/ 下全部对象，不动别人的", async () => {
    const store = r2AvatarStore(env.USER_MEDIA, (key) => key);
    for (let index = 0; index < 3; index += 1)
      await store.put(`avatars/u-1/${index}.webp`, webp(), "image/webp");
    await store.put("avatars/u-10/0.webp", webp(), "image/webp");
    await store.deleteAllFor("u-1");
    expect(await keys()).toEqual(["avatars/u-10/0.webp"]);
  });
});

describe("protected names (ADR-0282 §7, SIGLA-2304)", () => {
  it("用户名 / 显示名命中保护词时被拒；正常名放行", async () => {
    const a = await login();
    for (const username of ["Sig1a", "0fficial", "siglasupport", "5taff"]) {
      const response = await request(
        "/me/username",
        "PUT",
        { username },
        (await login()).accessToken,
      );
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ error: "USERNAME_UNAVAILABLE" });
    }
    const normal = await login();
    expect(
      (await request("/me/username", "PUT", { username: "modern" }, normal.accessToken)).status,
    ).toBe(200);
    expect(
      (await request("/me/username", "PUT", { username: "alice" }, a.accessToken)).status,
    ).toBe(200);

    const b = await login();
    for (const displayName of ["0fficial Support", "客服小王", "Sigla Official"]) {
      const response = await request("/me", "PATCH", { displayName }, b.accessToken);
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "VALIDATION_ERROR" });
    }
    expect(
      (await request("/me", "PATCH", { displayName: "小王 @ BTC" }, b.accessToken)).status,
    ).toBe(200);
    // 占用查询同样把保护词报成不可用。
    expect(
      await (
        await request("/usernames/sigla/availability", "GET", undefined, b.accessToken)
      ).json(),
    ).toEqual({ username: "sigla", available: false });
  });

  it("运营账号（badge = official）不受保护词限制", async () => {
    const operator = await login();
    await env.USER_DB.prepare("UPDATE users SET badge = 'official' WHERE user_id = ?")
      .bind(operator.user.userId)
      .run();
    expect(
      (await request("/me/username", "PUT", { username: "0fficial" }, operator.accessToken)).status,
    ).toBe(200);
    expect(
      (await request("/me", "PATCH", { displayName: "客服官方" }, operator.accessToken)).status,
    ).toBe(200);
  });
});
