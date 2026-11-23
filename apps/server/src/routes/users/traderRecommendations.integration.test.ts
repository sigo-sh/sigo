// 推荐交易员接口（SIGLA-2105）：真实 D1 + 真实路由；唯一替身是 Leaderboard 上游。
// 覆盖 AC：门槛过滤、排序、Sigla 公开用户叠身份、discoverable = 0 不出现。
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
const app = createServerApp({ now: () => initialTime });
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

async function setSettings(
  userId: string,
  settings: { showTradingStats: 0 | 1; discoverable: 0 | 1 },
) {
  await env.USER_DB.prepare(
    `INSERT INTO user_settings(user_id,show_trading_stats,discoverable,updated_at) VALUES (?,?,?,?)
     ON CONFLICT(user_id) DO UPDATE SET
       show_trading_stats=excluded.show_trading_stats,
       discoverable=excluded.discoverable`,
  )
    .bind(
      userId,
      settings.showTradingStats,
      settings.discoverable,
      new Date(initialTime).toISOString(),
    )
    .run();
}

function leaderboardRow({
  address,
  name = null,
  accountValue,
  pnl,
  roi,
}: {
  readonly address: string;
  readonly name?: string | null;
  readonly accountValue: string;
  readonly pnl: string;
  readonly roi: string;
}): LeaderboardRow {
  const windows = ["day", "week", "month", "allTime"].map((window) => [
    window,
    { pnl, roi, vlm: "1000" },
  ]);
  return parseLeaderboardStats({
    leaderboardRows: [
      { ethAddress: address, displayName: name, accountValue, windowPerformances: windows },
    ],
  })[0]!;
}

function recommend() {
  return app.request("/api/user/v1/traders/recommended", {}, runtime);
}

beforeEach(async () => {
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  leaderboard.rows = [];
  permit.limit.mockClear();
  await applyD1Migrations(env.USER_DB, env.USER_TEST_MIGRATIONS);
  await applyD1Migrations(env.SOCIAL_DB, env.SOCIAL_TEST_MIGRATIONS);
  await env.USER_DB.batch(
    ["user_settings", "username_registry", "user_sessions", "login_challenges", "users"].map(
      (table) => env.USER_DB.prepare(`DELETE FROM ${table}`),
    ),
  );
});

afterEach(() => vi.restoreAllMocks());

describe("trader recommendations (SIGLA-2105)", () => {
  it("门槛过滤 + 排序 + Sigla 公开用户叠身份 + discoverable=0 不出现", async () => {
    const hidden = await named("hidden");
    const small = await named("small");
    const publicUser = await named("whale");
    const privateUser = await named("private");
    await setSettings(hidden.user.userId, { showTradingStats: 1, discoverable: 0 });
    await setSettings(privateUser.user.userId, { showTradingStats: 0, discoverable: 1 });

    leaderboard.rows = [
      leaderboardRow({
        address: hidden.user.walletAddress,
        name: "hidden",
        accountValue: "100000",
        pnl: "9000",
        roi: "0.5",
      }),
      leaderboardRow({
        address: small.user.walletAddress,
        name: "small",
        accountValue: "9999.99",
        pnl: "8000",
        roi: "0.4",
      }),
      leaderboardRow({
        address: "0x" + "11".repeat(20),
        name: "negative-roi",
        accountValue: "100000",
        pnl: "7000",
        roi: "0",
      }),
      leaderboardRow({
        address: "0x" + "22".repeat(20),
        name: "leader",
        accountValue: "100000",
        pnl: "6000",
        roi: "0.1",
      }),
      leaderboardRow({
        address: publicUser.user.walletAddress,
        name: "whale-fund",
        accountValue: "100000",
        pnl: "5000",
        roi: "0.2",
      }),
      leaderboardRow({
        address: "0x" + "33".repeat(20),
        name: "anonymous",
        accountValue: "100000",
        pnl: "5000",
        roi: "0.1",
      }),
      leaderboardRow({
        address: privateUser.user.walletAddress,
        name: "private",
        accountValue: "100000",
        pnl: "4000",
        roi: "0.1",
      }),
    ];

    const response = await recommend();
    expect(response.status).toBe(200);
    const body = await response.json<{
      items: ReadonlyArray<{
        address: string;
        user: { userId: string; username: string; walletAddress?: string } | null;
        leaderboardName: string | null;
        monthPnl: string;
        monthRoi: string;
      }>;
    }>();

    expect(body.items.map((item) => item.address)).toEqual([
      "0x" + "22".repeat(20),
      publicUser.user.walletAddress.toLowerCase(),
      "0x" + "33".repeat(20),
      privateUser.user.walletAddress.toLowerCase(),
    ]);
    // 同 PnL 下 Sigla 公开用户靠前，并叠上身份。
    expect(body.items[1]).toMatchObject({
      user: {
        userId: publicUser.user.userId,
        username: "whale",
        walletAddress: publicUser.user.walletAddress.toLowerCase(),
      },
      leaderboardName: "whale-fund",
      monthPnl: "5000",
      monthRoi: "0.2",
    });
    // 未公开交易表现的 Sigla 用户与匿名地址一致：不叠身份。
    expect(body.items[3]?.user).toBeNull();
    expect(body.items[3]?.leaderboardName).toBe("private");
    // 关闭可发现 / 低于门槛 / ROI ≤ 0 的地址一条都不出现。
    const addresses = body.items.map((item) => item.address);
    expect(addresses).not.toContain(hidden.user.walletAddress.toLowerCase());
    expect(addresses).not.toContain(small.user.walletAddress.toLowerCase());
    expect(addresses).not.toContain("0x" + "11".repeat(20));
  });
});
