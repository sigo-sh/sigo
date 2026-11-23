import { applyD1Migrations, createExecutionContext, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ContractInputError } from "@sigla/contract-kit";
import { parseLeaderboardStats } from "@sigla/leaderboard/server";
import { NO_TRACE } from "@sigla/observability/testing";
import { sessionRpcContract } from "@sigla/users/contract";
import { hashUserSecret } from "@sigla/users/server";

import type { Env } from "../../bindings";
import { SessionRpc } from "./sessionRpc";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- Cloudflare 测试 binding 的纯类型扩展
  namespace Cloudflare {
    interface Env {
      USER_TEST_MIGRATIONS: D1Migration[];
      BILLING_TEST_MIGRATIONS: D1Migration[];
    }
  }
}

const USER_ID = "7a2e4b1c-9d3f-4e5a-8b6c-1d2e3f4a5b6c";
const WALLET = "0x" + "ab".repeat(20);
const TOKEN = "s".repeat(43);

const leaderboardRows = vi.hoisted(() => ({ rows: [] as readonly unknown[] }));
vi.mock("./traderLeaderboard", () => ({
  readTraderLeaderboard: vi.fn(async () => leaderboardRows.rows as never),
}));

function rpc(override: Env = env) {
  return new SessionRpc(createExecutionContext(), override);
}

async function seedSession(
  token: string,
  expiresAt: string,
  sessionId: string = crypto.randomUUID(),
) {
  await env.USER_DB.batch([
    env.USER_DB.prepare(
      "INSERT OR IGNORE INTO users (user_id, wallet_address, created_at, updated_at) VALUES (?, ?, ?, ?)",
    ).bind(USER_ID, WALLET, "2026-10-01T00:00:00.000Z", "2026-10-01T00:00:00.000Z"),
    env.USER_DB.prepare(
      "INSERT INTO user_sessions (session_id, access_token_hash, access_expires_at, refresh_token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).bind(
      sessionId,
      await hashUserSecret(token),
      expiresAt,
      await hashUserSecret(`refresh:${token}`),
      USER_ID,
      "2026-10-01T00:00:00.000Z",
      expiresAt,
    ),
  ]);
}

/** free 档的权益快照（BILLING_DB 种子；没有 `entitlements` 行 → version 0）。 */
const FREE_ENTITLEMENT = {
  planKey: "free",
  accessUntil: null,
  version: 0,
  features: {
    "bot.computer": 1,
    "bot.custom_mcp_servers.max": 1,
    "bot.hosted_premium_model": 0,
    "bot.platform_allowance_daily": 100000,
    "bot.push_per_day": 30,
    "bot.routines.max": 20,
    "bot.search_per_day": 30,
    "social.channels.enabled": 0,
    "social.groups_owned.max": 1,
    "strategy.backtests_per_day": 100,
    "strategy.deployments.max": 10,
  },
};

beforeEach(async () => {
  await applyD1Migrations(env.USER_DB, env.USER_TEST_MIGRATIONS);
  // 资料读面的关注计数在 SOCIAL_DB（SIGLA-1933）。
  await applyD1Migrations(env.SOCIAL_DB, env.SOCIAL_TEST_MIGRATIONS);
  await applyD1Migrations(env.BILLING_DB!, env.BILLING_TEST_MIGRATIONS);
  await env.BILLING_DB!.prepare("DELETE FROM entitlements").run();
  await env.USER_DB.batch(
    ["username_registry", "user_sessions", "login_challenges", "users"].map((table) =>
      env.USER_DB.prepare(`DELETE FROM ${table}`),
    ),
  );
});

describe("SessionRpc.lastSeenAt（strategy → server：用户最近一次用 App 的时刻，SIGLA-1879）", () => {
  it("取该用户所有会话里最晚的 last_seen_at（没刷新过的按创建时刻）；没有会话 → null", async () => {
    await expect(rpc().lastSeenAt({ userId: USER_ID }, NO_TRACE)).resolves.toBeNull();
    await seedSession(TOKEN, "2099-01-01T00:00:00.000Z");
    await expect(rpc().lastSeenAt({ userId: USER_ID }, NO_TRACE)).resolves.toBe(
      "2026-10-01T00:00:00.000Z",
    );
    await env.USER_DB.prepare(
      "UPDATE user_sessions SET last_seen_at='2026-10-20T08:00:00.000Z'",
    ).run();
    await seedSession("t".repeat(43), "2099-01-01T00:00:00.000Z");
    await expect(rpc().lastSeenAt({ userId: USER_ID }, NO_TRACE)).resolves.toBe(
      "2026-10-20T08:00:00.000Z",
    );
  });

  it("用户库没绑：抛错，策略据此不判休眠", async () => {
    await expect(
      rpc({ ...env, USER_DB: undefined } as unknown as Env).lastSeenAt(
        { userId: USER_ID },
        NO_TRACE,
      ),
    ).rejects.toThrow("USER_DB_UNAVAILABLE");
  });
});

describe("SessionRpc.readTraderLeaderboard（bot → server 榜单读，SIGLA-2109）", () => {
  it("按窗口 / 指标取榜单，叠加已命名且公开交易表现的 Sigla 身份；用户库没绑抛错", async () => {
    await env.USER_DB.batch([
      env.USER_DB.prepare(
        "INSERT INTO users (user_id, wallet_address, created_at, updated_at) VALUES (?, ?, ?, ?)",
      ).bind(USER_ID, WALLET, "2026-10-01T00:00:00.000Z", "2026-10-01T00:00:00.000Z"),
      env.USER_DB.prepare(
        "INSERT INTO username_registry (username, user_id, acquired_at) VALUES (?, ?, ?)",
      ).bind("alice", USER_ID, "2026-10-01T00:00:00.000Z"),
    ]);
    leaderboardRows.rows = parseLeaderboardStats({
      leaderboardRows: [
        {
          ethAddress: WALLET,
          displayName: "alice-fund",
          accountValue: "100000",
          windowPerformances: [
            ["day", { pnl: "1", roi: "0.1", vlm: "10" }],
            ["week", { pnl: "200", roi: "0.2", vlm: "20" }],
            ["month", { pnl: "300", roi: "0.3", vlm: "30" }],
            ["allTime", { pnl: "400", roi: "0.4", vlm: "40" }],
          ],
        },
      ],
    });

    const entries = await rpc().readTraderLeaderboard(
      {
        network: "mainnet",
        window: "week",
        metric: "pnl",
        limit: 5,
      },
      NO_TRACE,
    );
    expect(entries).toMatchObject([
      {
        address: WALLET,
        leaderboardName: "alice-fund",
        user: { userId: USER_ID, username: "alice" },
        pnl: "200",
        roi: "0.2",
        volume: "20",
        accountValue: "100000",
      },
    ]);

    await expect(
      rpc({ ...env, USER_DB: undefined } as unknown as Env).readTraderLeaderboard(
        {
          network: "mainnet",
          window: "week",
          metric: "pnl",
          limit: 5,
        },
        NO_TRACE,
      ),
    ).rejects.toThrow("USER_DB_UNAVAILABLE");
  });
});

describe("SessionRpc.verifySession（bot → server 会话验证入口）", () => {
  it("有效会话 → 所有者键 + 钱包地址 + 签发端（存量会话都是 mobile）", async () => {
    await seedSession(TOKEN, "2099-01-01T00:00:00.000Z", "session-1");
    await expect(rpc().verifySession({ bearer: TOKEN }, NO_TRACE)).resolves.toEqual({
      userId: USER_ID,
      sessionId: "session-1",
      walletAddress: WALLET,
      client: "mobile",
      entitlement: FREE_ENTITLEMENT,
    });
  });

  it("web 会话 → client: web（bot 据此查能力表，ADR-0197）", async () => {
    await seedSession(TOKEN, "2099-01-01T00:00:00.000Z");
    await env.USER_DB.prepare("UPDATE user_sessions SET client='web'").run();
    await expect(rpc().verifySession({ bearer: TOKEN }, NO_TRACE)).resolves.toMatchObject({
      client: "web",
    });
  });

  it("已登出（ended_at 有值、行还在）→ null", async () => {
    await seedSession(TOKEN, "2099-01-01T00:00:00.000Z");
    await env.USER_DB.prepare("UPDATE user_sessions SET ended_at='2026-10-02T00:00:00.000Z'").run();
    await expect(rpc().verifySession({ bearer: TOKEN }, NO_TRACE)).resolves.toBeNull();
  });

  it("过期会话 → null", async () => {
    await seedSession(TOKEN, "2026-10-02T00:00:00.000Z");
    await expect(rpc().verifySession({ bearer: TOKEN }, NO_TRACE)).resolves.toBeNull();
  });

  it("不存在 / 已撤销（删行）→ null，且不缓存：撤销后立刻失效", async () => {
    await seedSession(TOKEN, "2099-01-01T00:00:00.000Z");
    await expect(rpc().verifySession({ bearer: TOKEN }, NO_TRACE)).resolves.not.toBeNull();
    await env.USER_DB.prepare("DELETE FROM user_sessions").run();
    await expect(rpc().verifySession({ bearer: TOKEN }, NO_TRACE)).resolves.toBeNull();
    await expect(rpc().verifySession({ bearer: "x".repeat(43) }, NO_TRACE)).resolves.toBeNull();
  });

  it("形状不对的 bearer → null", async () => {
    await expect(rpc().verifySession({ bearer: "not a token" }, NO_TRACE)).resolves.toBeNull();
  });

  it("有权益行 → 下发该档位、access_until、version 与该档位的全部权益值（ADR-0236 决策 13）", async () => {
    await seedSession(TOKEN, "2099-01-01T00:00:00.000Z");
    await env
      .BILLING_DB!.prepare(
        `INSERT INTO entitlements (user_id, plan_key, source, source_id, access_until, version, computed_at)
       VALUES (?, 'pro', 'grant', 'g-1', '2026-12-01T00:00:00.000Z', 4, '2026-11-01T00:00:00.000Z')`,
      )
      .bind(USER_ID)
      .run();
    const session = await rpc().verifySession({ bearer: TOKEN }, NO_TRACE);
    expect(session?.entitlement).toMatchObject({
      planKey: "pro",
      accessUntil: "2026-12-01T00:00:00.000Z",
      version: 4,
      features: { "bot.routines.max": 100, "bot.search_per_day": 150 },
    });
  });

  it("BILLING_DB 未绑 / 读失败 → 会话照常有效、不带权益（执行方保留上一次的快照）", async () => {
    await seedSession(TOKEN, "2099-01-01T00:00:00.000Z");
    const { BILLING_DB: _unbound, ...withoutBilling } = env;
    const session = await rpc(withoutBilling).verifySession({ bearer: TOKEN }, NO_TRACE);
    expect(session).toMatchObject({ userId: USER_ID });
    expect(session).not.toHaveProperty("entitlement");
  });

  it("USER_DB 未绑定 → 抛错（由 bot 回 503），不伪装成会话无效", async () => {
    const { USER_DB: _unbound, ...withoutDb } = env;
    await expect(rpc(withoutDb).verifySession({ bearer: TOKEN }, NO_TRACE)).rejects.toThrow(
      "USER_DB_UNAVAILABLE",
    );
  });
});

describe("SessionRpc × sessionRpcContract（契约样例驱动，ADR-0319 §4，SIG-73）", () => {
  // 契约里每个方法的每份样例入参，外加一个「新调用方先发」的多余字段：被调方必须剥掉不拒（宽进）；有结果就必须合出参 schema。
  // 依赖未装配的环境（推送栈、HL 入金账本）可以照实抛业务错，但绝不能是 `ContractInputError`。
  const cases = Object.entries(sessionRpcContract.methods).flatMap(([method, descriptor]) =>
    descriptor.examples.map((example) => ({ method, descriptor, example })),
  );

  it.each(cases)(
    "$method · $example.name：多余字段剥掉不拒，出参合契约",
    async ({ method, descriptor, example }) => {
      await seedSession(TOKEN, "2099-01-01T00:00:00.000Z");
      const call = Reflect.get(rpc(), method) as (
        input: unknown,
        trace: typeof NO_TRACE,
      ) => Promise<unknown>;
      const outcome = await call
        .call(rpc(), { ...(example.input as object), addedByNewerCaller: true }, NO_TRACE)
        .then(
          (value) => ({ ok: true as const, value }),
          (error: unknown) => ({ ok: false as const, error }),
        );
      if (outcome.ok) expect(descriptor.output.safeParse(outcome.value).success).toBe(true);
      else expect(outcome.error).not.toBeInstanceOf(ContractInputError);
    },
  );

  it("缺必填字段：ContractInputError（不是 TypeError，也不静默放行）", async () => {
    await expect(
      rpc().verifySessionReference({ userId: USER_ID } as never, NO_TRACE),
    ).rejects.toBeInstanceOf(ContractInputError);
  });

  it("真会话的出参能被调用方的出参 schema 解析（verifySession 带权益）", async () => {
    await seedSession(TOKEN, "2099-01-01T00:00:00.000Z");
    const session = await rpc().verifySession(
      { bearer: TOKEN, addedByNewerCaller: 1 } as never,
      NO_TRACE,
    );
    expect(sessionRpcContract.methods.verifySession.output.parse(session)).toEqual(session);
  });
});
