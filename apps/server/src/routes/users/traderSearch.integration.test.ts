// 交易员搜索接口的隐私矩阵与合并语义（ADR-0251）。真实 D1 schema + 真实路由；
// 唯一替身是 Leaderboard 上游（server 缓存背后的一次 HL 读），避免测试打外部网络。
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { parseLeaderboardStats, type LeaderboardRow } from "@sigla/leaderboard/server";
import type { UserProfile } from "@sigla/users/server";

import { createServerApp } from "../../app";
import type { Env } from "../../bindings";

const leaderboard = vi.hoisted(() => ({ rows: [] as unknown[] }));
vi.mock("./traderLeaderboard", () => ({
  readTraderLeaderboard: vi.fn(async () => leaderboard.rows as never),
}));

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- Cloudflare 测试 binding 的纯类型扩展
  namespace Cloudflare {
    interface Env {
      USER_TEST_MIGRATIONS: D1Migration[];
      SOCIAL_TEST_MIGRATIONS: D1Migration[];
    }
  }
}

interface Login {
  accessToken: string;
  user: UserProfile;
}

const initialTime = Date.parse("2026-11-08T08:00:00.000Z");
let now = initialTime;
const app = createServerApp({ now: () => now });
const permit = { limit: vi.fn(async () => ({ success: true })) };
const runtime: Env = {
  ...env,
  USER_AUTH_ORIGIN: "http://localhost:8787",
  USER_AUTH_CHAIN_ID: "31337",
  HYPERLIQUID_API_URL: "https://api.hyperliquid-testnet.xyz",
  USER_LIMIT_5: permit,
  USER_LIMIT_10: permit,
  USER_LIMIT_30: permit,
  USER_LIMIT_60: permit,
  USER_LIMIT_120: permit,
};

function request(path: string, token?: string, override: Env = runtime) {
  return app.request(
    "/api/user/v1" + path,
    { headers: token ? { Authorization: "Bearer " + token } : {} },
    override,
  );
}

async function login() {
  const account = privateKeyToAccount(generatePrivateKey());
  const challenge = await app.request(
    "/api/user/v1/auth/challenges",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ walletAddress: account.address }),
    },
    runtime,
  );
  const value = await challenge.json<{ challengeId: string; message: string }>();
  const response = await app.request(
    "/api/user/v1/auth/session",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        challengeId: value.challengeId,
        signature: await account.signMessage({ message: value.message }),
      }),
    },
    runtime,
  );
  return response.json<Login>();
}

async function named(name: string) {
  const session = await login();
  const response = await app.request(
    "/api/user/v1/me/username",
    {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + session.accessToken,
      },
      body: JSON.stringify({ username: name }),
    },
    runtime,
  );
  return { ...session, user: await response.json<UserProfile>() };
}

async function setShowTradingStats(userId: string, value: 0 | 1) {
  await env.USER_DB.prepare(
    `INSERT INTO user_settings(user_id,show_trading_stats,updated_at) VALUES (?,?,?)
     ON CONFLICT(user_id) DO UPDATE SET show_trading_stats=excluded.show_trading_stats`,
  )
    .bind(userId, value, new Date(now).toISOString())
    .run();
}

async function setDiscoverable(userId: string, value: 0 | 1) {
  await env.USER_DB.prepare(
    `INSERT INTO user_settings(user_id,discoverable,updated_at) VALUES (?,?,?)
     ON CONFLICT(user_id) DO UPDATE SET discoverable=excluded.discoverable`,
  )
    .bind(userId, value, new Date(now).toISOString())
    .run();
}

function leaderboardRow(address: string, displayName: string | null): LeaderboardRow {
  const windows = ["day", "week", "month", "allTime"].map((window) => [
    window,
    { pnl: "4200000", roi: "0.124", vlm: "1000" },
  ]);
  return parseLeaderboardStats({
    leaderboardRows: [
      {
        ethAddress: address,
        displayName,
        accountValue: "999980000",
        windowPerformances: windows,
      },
    ],
  })[0]!;
}

function search(query: string, token?: string, override: Env = runtime) {
  return request(`/traders/search?q=${encodeURIComponent(query)}`, token, override);
}

beforeEach(async () => {
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  now = initialTime;
  leaderboard.rows = [];
  permit.limit.mockClear();
  await applyD1Migrations(env.USER_DB, env.USER_TEST_MIGRATIONS);
  await applyD1Migrations(env.SOCIAL_DB, env.SOCIAL_TEST_MIGRATIONS);
  await env.USER_DB.batch(
    ["user_settings", "username_registry", "user_sessions", "login_challenges", "users"].map(
      (table) => env.USER_DB.prepare(`DELETE FROM ${table}`),
    ),
  );
  // 关注图与计数在 SOCIAL_DB（SIGLA-1933）。
  await env.SOCIAL_DB.batch(
    ["user_follows", "user_social_counters"].map((table) =>
      env.SOCIAL_DB.prepare(`DELETE FROM ${table}`),
    ),
  );
});

afterEach(() => vi.restoreAllMocks());

describe("trader search (ADR-0251)", () => {
  it("合并同地址的用户与榜单，公开用户带 30D 快照，未公开用户只给粉丝数", async () => {
    const hyena = await named("hyena");
    const hyun = await named("hyun");
    const hyde = await named("hyde");
    await setShowTradingStats(hyde.user.userId, 0);
    leaderboard.rows = [
      leaderboardRow(hyena.user.walletAddress, "hyena-whale"),
      leaderboardRow(hyde.user.walletAddress, "hyde"),
    ];

    const response = await search("hy");
    expect(response.status).toBe(200);
    const body = await response.json<{
      items: ReadonlyArray<{
        address: string | null;
        user: { userId: string; followerCount: number; walletAddress?: string } | null;
        leaderboardName: string | null;
        accountValue: string | null;
        monthPnl: string | null;
      }>;
    }>();
    const byUser = new Map(
      body.items.flatMap((item) => (item.user === null ? [] : [[item.user.userId, item]])),
    );

    expect(byUser.get(hyena.user.userId)).toMatchObject({
      address: hyena.user.walletAddress,
      leaderboardName: "hyena-whale",
      accountValue: "999980000",
      monthPnl: "4200000",
    });
    expect(byUser.get(hyde.user.userId)).toMatchObject({
      address: null,
      leaderboardName: null,
      accountValue: null,
      monthPnl: null,
    });
    expect(byUser.get(hyde.user.userId)?.user?.walletAddress).toBeUndefined();
    expect(byUser.get(hyun.user.userId)).toMatchObject({
      address: hyun.user.walletAddress,
      leaderboardName: null,
      accountValue: null,
      monthPnl: null,
    });
    // 同地址的用户与榜单只出现一次
    expect(body.items.filter((item) => item.address === hyena.user.walletAddress)).toHaveLength(1);
    // 未公开交易表现的用户即使地址在榜上，也不另出匿名行（同地址合并 + 不出交易数字）
    expect(
      body.items.some((item) => item.user === null && item.address === hyde.user.walletAddress),
    ).toBe(false);
  });

  it("过滤 discoverable=0、未命名、已注销；非 Sigla 榜单地址仍可被搜到", async () => {
    const hidden = await named("hiddena");
    await setDiscoverable(hidden.user.userId, 0);
    const unnamed = await login();
    const gone = await named("gonea");
    await env.USER_DB.prepare("UPDATE users SET deactivated_at = ? WHERE user_id = ?")
      .bind(new Date(now).toISOString(), gone.user.userId)
      .run();
    const stranger = "0x" + "ab".repeat(20);
    leaderboard.rows = [
      leaderboardRow(stranger, "hiddena-whale"),
      // 隐藏用户自己的地址也在榜上：不能从榜单名绕回搜索。
      leaderboardRow(hidden.user.walletAddress, "hiddena"),
    ];

    const body = await (
      await search("hiddena")
    ).json<{ items: ReadonlyArray<{ address: string | null; user: unknown }> }>();

    expect(body.items).toEqual([
      {
        address: stranger,
        user: null,
        leaderboardName: "hiddena-whale",
        accountValue: "999980000",
        monthPnl: "4200000",
      },
    ]);
    expect(body.items.some((item) => item.address === hidden.user.walletAddress)).toBe(false);
    expect(body.items.some((item) => item.address === unnamed.user.walletAddress)).toBe(false);
    expect(body.items.some((item) => item.address === gone.user.walletAddress)).toBe(false);
  });

  it("关闭可被发现（走真实写路径）：搜索与推荐消失，链接与关注列表仍可达", async () => {
    const alice = await named("alice");
    const bob = await named("bob");
    await app.request(
      "/api/user/v1/me/following/" + alice.user.userId,
      { method: "PUT", headers: { Authorization: "Bearer " + bob.accessToken } },
      runtime,
    );

    // 读写路径接上 discoverable：PATCH /me 关掉后 /me 立刻返回新值。
    const patched = await app.request(
      "/api/user/v1/me",
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + alice.accessToken,
        },
        body: JSON.stringify({ discoverable: false }),
      },
      runtime,
    );
    expect(patched.status).toBe(200);
    expect((await patched.json<UserProfile>()).discoverable).toBe(false);

    leaderboard.rows = [leaderboardRow(alice.user.walletAddress, "alice-whale")];

    // 搜索：用户名命中与榜单名命中都不出（不能从榜单名绕回）。
    for (const query of ["alice", "alice-whale"]) {
      const body = await (await search(query)).json<{ items: unknown[] }>();
      expect(body.items).toEqual([]);
    }
    // 推荐：即使账户价值过门槛也不出现。
    const recommended = await (
      await request("/traders/recommended")
    ).json<{ items: ReadonlyArray<{ address: string }> }>();
    expect(recommended.items.some((item) => item.address === alice.user.walletAddress)).toBe(false);

    // 分享链接：按用户名与按 userId 都仍能打开主页。
    const byName = await request("/users/by-username/alice");
    expect(byName.status).toBe(200);
    expect((await byName.json<Record<string, unknown>>())["userId"]).toBe(alice.user.userId);
    const byId = await request(`/users/${alice.user.userId}`);
    expect(byId.status).toBe(200);
    expect((await byId.json<Record<string, unknown>>())["username"]).toBe("alice");

    // 关注列表：关系与入口不受影响。
    const followers = await (
      await request(`/users/${alice.user.userId}/followers`)
    ).json<{ items: ReadonlyArray<{ user: { userId: string } }> }>();
    expect(followers.items.map((item) => item.user.userId)).toContain(bob.user.userId);
  });

  it("完整地址直达：公开用户出身份，未公开用户只出匿名地址", async () => {
    const open = await named("alice");
    const closed = await named("bob");
    await setShowTradingStats(closed.user.userId, 0);
    leaderboard.rows = [leaderboardRow(closed.user.walletAddress, "bob-whale")];

    const openBody = await (
      await search(open.user.walletAddress.toUpperCase().replace(/^0X/, "0x"))
    ).json<{ items: Array<{ user: { userId: string } | null; address: string | null }> }>();
    expect(openBody.items).toHaveLength(1);
    expect(openBody.items[0]?.user?.userId).toBe(open.user.userId);
    expect(openBody.items[0]?.address).toBe(open.user.walletAddress);

    const closedBody = await (
      await search(closed.user.walletAddress)
    ).json<{ items: Array<{ user: unknown; address: string | null }> }>();
    expect(closedBody.items).toHaveLength(1);
    expect(closedBody.items[0]?.user).toBeNull();
    expect(closedBody.items[0]?.address).toBe(closed.user.walletAddress);
  });

  it("地址片段与位数不符按普通文本搜，不产生直达卡", async () => {
    const fragment = await (await search("0x9893")).json<{ items: unknown[] }>();
    const shortAddress = await (await search("0x" + "a".repeat(39))).json<{ items: unknown[] }>();
    const longAddress = await (await search("0x" + "a".repeat(41))).json<{ items: unknown[] }>();
    expect(fragment.items).toEqual([]);
    expect(shortAddress.items).toEqual([]);
    expect(longAddress.items).toEqual([]);
  });

  it("短查询被拒，地址除外", async () => {
    for (const query of ["h", "@h", "@"]) {
      const response = await search(query);
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "VALIDATION_ERROR" });
    }
  });

  it("按 IP 与会话双桶限流", async () => {
    const ipLimited: Env = {
      ...runtime,
      USER_LIMIT_30: {
        limit: vi.fn(async ({ key }) => ({ success: !key.startsWith("trader-search-ip:") })),
      },
    };
    expect((await search("alice", undefined, ipLimited)).status).toBe(429);

    const sessionLimited: Env = {
      ...runtime,
      USER_LIMIT_30: {
        limit: vi.fn(async ({ key }) => ({ success: !key.startsWith("trader-search-session:") })),
      },
    };
    const session = await login();
    expect((await search("alice", undefined, sessionLimited)).status).toBe(200);
    expect((await search("alice", session.accessToken, sessionLimited)).status).toBe(429);
  });
});
