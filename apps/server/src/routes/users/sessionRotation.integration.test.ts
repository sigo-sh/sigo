// 用户会话凭据：短期 access token + 轮换 refresh token（SIGLA-2063，PRD SIGLA-2062）。
// 只经 HTTP 路由与 Bot 会话 RPC 观察行为；时间用请求上下文注入的 nowMs。
import { applyD1Migrations, createExecutionContext, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NO_TRACE } from "@sigla/observability/testing";
import { hashUserSecret, maintainUserData, type UserProfile } from "@sigla/users/server";

import { createServerApp } from "../../app";
import type { Env } from "../../bindings";
import { SessionRpc } from "./sessionRpc";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- Cloudflare 测试 binding 的纯类型扩展
  namespace Cloudflare {
    interface Env {
      USER_TEST_MIGRATIONS: D1Migration[];
      NOTIFICATION_TEST_MIGRATIONS: D1Migration[];
    }
  }
}

interface TokenPair {
  accessToken: string;
  accessTokenExpiresAt: string;
  refreshToken: string;
  sessionExpiresAt: string;
  user: UserProfile;
}

const HOUR = 3_600_000;
const DAY = 86_400_000;
let now = Date.parse("2026-11-06T08:00:00.000Z");
const app = createServerApp({ now: () => now });
const permit = { limit: async () => ({ success: true }) };
const runtime: Env = {
  ...env,
  USER_AUTH_ORIGIN: "http://localhost:8787",
  USER_AUTH_CHAIN_ID: "31337",
  NOTIFICATIONS_ENABLED: "true",
  NOTIFICATIONS_NETWORK: "testnet",
  NOTIFICATIONS_ORIGIN: "http://localhost:8787",
  EXPO_ACCESS_TOKEN: "test",
  USER_LIMIT_5: permit,
  USER_LIMIT_10: permit,
  USER_LIMIT_30: permit,
  USER_LIMIT_60: permit,
  USER_LIMIT_120: permit,
};

function request(path: string, init: { method?: string; token?: string; body?: unknown } = {}) {
  return app.request(
    "/api/user/v1" + path,
    {
      method: init.method ?? "GET",
      headers: {
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(init.token ? { Authorization: "Bearer " + init.token } : {}),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    },
    runtime,
  );
}

function installation() {
  return { installationId: crypto.randomUUID(), name: "iPhone", platform: "ios", system: "iOS 26" };
}

async function login(device?: ReturnType<typeof installation>): Promise<TokenPair> {
  const wallet = privateKeyToAccount(generatePrivateKey());
  const challenge = await (
    await request("/auth/challenges", { method: "POST", body: { walletAddress: wallet.address } })
  ).json<{ challengeId: string; message: string }>();
  const response = await request("/auth/session", {
    method: "POST",
    body: {
      challengeId: challenge.challengeId,
      signature: await wallet.signMessage({ message: challenge.message }),
      ...(device ? { installation: device } : {}),
    },
  });
  expect(response.status).toBe(200);
  return response.json<TokenPair>();
}

function refresh(refreshToken: string) {
  return request("/auth/refresh", { method: "POST", body: { refreshToken } });
}

async function rotated(refreshToken: string): Promise<TokenPair> {
  const response = await refresh(refreshToken);
  expect(response.status).toBe(200);
  return response.json<TokenPair>();
}

function me(token: string) {
  return request("/me", { token });
}

beforeEach(async () => {
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  now = Date.parse("2026-11-06T08:00:00.000Z");
  await applyD1Migrations(env.USER_DB, env.USER_TEST_MIGRATIONS);
  // 资料读面的关注计数在 SOCIAL_DB（SIGLA-1933）。
  await applyD1Migrations(env.SOCIAL_DB, env.SOCIAL_TEST_MIGRATIONS);
  await applyD1Migrations(env.NOTIFICATION_DB, env.NOTIFICATION_TEST_MIGRATIONS);
});

afterEach(() => vi.restoreAllMocks());

describe("SIWE 兑换签发一对 token", () => {
  it("返回 access + refresh，access 1 小时、mobile 会话按闲置过期 90 天；库里只有 hash", async () => {
    const pair = await login();
    expect(pair).toMatchObject({
      accessTokenExpiresAt: new Date(now + HOUR).toISOString(),
      sessionExpiresAt: new Date(now + 90 * DAY).toISOString(),
    });
    expect(pair.accessToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(pair.refreshToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(pair.refreshToken).not.toBe(pair.accessToken);
    expect(pair).not.toHaveProperty("tokenType");

    const row = await env.USER_DB.prepare("SELECT * FROM user_sessions WHERE access_token_hash=?")
      .bind(await hashUserSecret(pair.accessToken))
      .first<Record<string, unknown>>();
    expect(row?.["refresh_token_hash"]).toBe(await hashUserSecret(pair.refreshToken));
    const stored = JSON.stringify(row);
    expect(stored).not.toContain(pair.accessToken);
    expect(stored).not.toContain(pair.refreshToken);
    expect((await me(pair.accessToken)).status).toBe(200);
  });
});

describe("POST /auth/refresh 轮换", () => {
  it("签发新的一对；旧 access 立即失效、旧 refresh 不能再用，新 access 可用", async () => {
    const first = await login();
    now += 10 * 60_000;
    const second = await rotated(first.refreshToken);
    expect(second.accessToken).not.toBe(first.accessToken);
    expect(second.refreshToken).not.toBe(first.refreshToken);
    expect(second.user.userId).toBe(first.user.userId);
    expect(second.accessTokenExpiresAt).toBe(new Date(now + HOUR).toISOString());
    // mobile 闲置过期：刷新把会话到期顺延到现在 + 90 天（SIGLA-2066）。
    expect(second.sessionExpiresAt).toBe(new Date(now + 90 * DAY).toISOString());

    expect((await me(first.accessToken)).status).toBe(401);
    expect((await me(second.accessToken)).status).toBe(200);
  });

  it("形状不对 / 不存在的 refresh token ⇒ 401 SESSION_INVALID", async () => {
    for (const refreshToken of ["short", "x".repeat(43)]) {
      const response = await refresh(refreshToken);
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: "SESSION_INVALID" });
    }
  });
});

describe("重用检测与 60 秒宽限（SIGLA-2065）", () => {
  const GRACE = 60_000;

  async function compromised(refreshToken: string) {
    const response = await refresh(refreshToken);
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "SESSION_COMPROMISED" });
  }

  it("60 秒内重放旧 refresh ⇒ 再签发一对，上一次签发的那一对作废", async () => {
    const first = await login();
    now += 5 * 60_000;
    const lost = await rotated(first.refreshToken);
    now += GRACE - 1;
    const retried = await rotated(first.refreshToken);
    expect(retried.user.userId).toBe(first.user.userId);
    expect(retried.accessToken).not.toBe(lost.accessToken);
    expect(retried.refreshToken).not.toBe(lost.refreshToken);
    // mobile 闲置过期：宽限内再签同样顺延到现在 + 90 天（SIGLA-2066）。
    expect(retried.sessionExpiresAt).toBe(new Date(now + 90 * DAY).toISOString());

    expect((await me(lost.accessToken)).status).toBe(401);
    expect((await me(retried.accessToken)).status).toBe(200);
    // 宽限续出来的这一对照常轮换。
    now += 2 * GRACE;
    expect((await me((await rotated(retried.refreshToken)).accessToken)).status).toBe(200);
  });

  it("旧 refresh 在换掉 60 秒整后才出现 ⇒ SESSION_COMPROMISED，会话结束，正主的新一对也 401", async () => {
    const first = await login();
    now += 5 * 60_000;
    const current = await rotated(first.refreshToken);
    now += GRACE;
    await compromised(first.refreshToken);

    expect((await me(current.accessToken)).status).toBe(401);
    // 正主随后用自己手里的新 refresh：同样得知是被盗退出，而不是笼统的无效。
    await compromised(current.refreshToken);
    const row = await env.USER_DB.prepare(
      "SELECT ended_at,end_reason FROM user_sessions WHERE refresh_token_hash=?",
    )
      .bind(await hashUserSecret(current.refreshToken))
      .first<{ ended_at: string; end_reason: string }>();
    expect(row).toEqual({ ended_at: new Date(now).toISOString(), end_reason: "compromised" });
  });

  it("更早之前的 refresh 出现（不论间隔）⇒ SESSION_COMPROMISED", async () => {
    const first = await login();
    now += HOUR;
    const second = await rotated(first.refreshToken);
    now += HOUR;
    const third = await rotated(second.refreshToken);
    await compromised(first.refreshToken);
    expect((await me(third.accessToken)).status).toBe(401);
    await compromised(third.refreshToken);
  });

  it("宽限作废的那一对的 refresh 后来出现 ⇒ SESSION_COMPROMISED", async () => {
    const first = await login();
    const lost = await rotated(first.refreshToken);
    const retried = await rotated(first.refreshToken);
    await compromised(lost.refreshToken);
    expect((await me(retried.accessToken)).status).toBe(401);
  });

  it("并发两次刷新同一个 refresh token：一次轮换、一次按宽限再签，最后只有一对有效", async () => {
    const pair = await login();
    const responses = await Promise.all([refresh(pair.refreshToken), refresh(pair.refreshToken)]);
    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    const pairs = await Promise.all(responses.map((response) => response.json<TokenPair>()));
    const statuses = await Promise.all(pairs.map(async (p) => (await me(p.accessToken)).status));
    expect(statuses.sort()).toEqual([200, 401]);
  });

  it("主动退出后的旧 refresh 不算被盗：SESSION_INVALID", async () => {
    const first = await login();
    const second = await rotated(first.refreshToken);
    expect(
      (await request("/auth/session", { method: "DELETE", token: second.accessToken })).status,
    ).toBe(204);
    now += HOUR;
    for (const token of [first.refreshToken, second.refreshToken]) {
      const response = await refresh(token);
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: "SESSION_INVALID" });
    }
    const row = await env.USER_DB.prepare(
      "SELECT end_reason FROM user_sessions WHERE refresh_token_hash=?",
    )
      .bind(await hashUserSecret(second.refreshToken))
      .first<{ end_reason: string }>();
    expect(row?.end_reason).toBe("signed_out");
  });
});

describe("退役 refresh 只留 30 天（ADR-0249 §2 取舍）", () => {
  async function retiredCount(userId: string) {
    const row = await env.USER_DB.prepare(
      `SELECT COUNT(*) AS n FROM user_session_retired_refresh_tokens
      WHERE session_id IN (SELECT session_id FROM user_sessions WHERE user_id=?)`,
    )
      .bind(userId)
      .first<{ n: number }>();
    return row?.n ?? 0;
  }

  it("退役超过 30 天的 refresh 再出现 ⇒ SESSION_INVALID，不判被盗，会话照常可用", async () => {
    const first = await login();
    now += HOUR;
    const second = await rotated(first.refreshToken);
    now += HOUR;
    const third = await rotated(second.refreshToken); // first 在此刻退役
    now += 30 * DAY;

    const response = await refresh(first.refreshToken);
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "SESSION_INVALID" });
    expect((await me((await rotated(third.refreshToken)).accessToken)).status).toBe(200);
  });

  it("维护清理删掉退役超过 30 天的 refresh，30 天内的留着", async () => {
    const first = await login();
    const second = await rotated(first.refreshToken);
    now += HOUR;
    const third = await rotated(second.refreshToken); // first 退役
    now += 29 * DAY;
    const fourth = await rotated(third.refreshToken); // second 退役
    expect(await retiredCount(first.user.userId)).toBe(2);
    now += DAY;

    await maintainUserData(env.USER_DB.withSession("first-primary"), now);

    expect(await retiredCount(first.user.userId)).toBe(1);
    expect((await me((await rotated(fourth.refreshToken)).accessToken)).status).toBe(200);
  });

  it("维护清理删掉结束超过 30 天的会话（退出 / 撤销 / 被盗），30 天内结束的留着以回报结束原因", async () => {
    const signedOut = await login();
    expect(
      (await request("/auth/session", { method: "DELETE", token: signedOut.accessToken })).status,
    ).toBe(204);
    const stolen = await login();
    now += HOUR;
    const current = await rotated(stolen.refreshToken);
    now += HOUR;
    await refresh(stolen.refreshToken); // 判被盗、会话结束
    now += 29 * DAY;
    const live = await login();

    await maintainUserData(env.USER_DB.withSession("first-primary"), now);
    const recent = await refresh(current.refreshToken);
    expect(await recent.json()).toEqual({ error: "SESSION_COMPROMISED" });

    now += DAY;
    await maintainUserData(env.USER_DB.withSession("first-primary"), now);
    const rows = await env.USER_DB.prepare(
      "SELECT user_id,ended_at FROM user_sessions WHERE user_id IN (?,?,?)",
    )
      .bind(signedOut.user.userId, stolen.user.userId, live.user.userId)
      .all<{ user_id: string; ended_at: string | null }>();
    expect(rows.results).toEqual([{ user_id: live.user.userId, ended_at: null }]);
    expect((await me((await rotated(live.refreshToken)).accessToken)).status).toBe(200);
  });
});

describe("access token 与 refresh token 的边界", () => {
  it("access token 在签发后 1 小时整失效，refresh 仍可换出新 access", async () => {
    const pair = await login();
    now += HOUR - 1;
    expect((await me(pair.accessToken)).status).toBe(200);
    now += 1;
    const expired = await me(pair.accessToken);
    expect(expired.status).toBe(401);
    expect(await expired.json()).toEqual({ error: "SESSION_INVALID" });
    expect((await me((await rotated(pair.refreshToken)).accessToken)).status).toBe(200);
  });

  it("refresh token 不能调普通接口", async () => {
    const pair = await login();
    expect((await me(pair.refreshToken)).status).toBe(401);
    expect((await request("/me/devices", { token: pair.refreshToken })).status).toBe(401);
    expect(
      (await request("/auth/session", { method: "DELETE", token: pair.refreshToken })).status,
    ).toBe(204);
    // 拿 refresh 当 access 退出不会结束会话。
    expect((await me(pair.accessToken)).status).toBe(200);
  });

  it("会话到期后 refresh 失败", async () => {
    const pair = await login();
    now += 90 * DAY;
    expect((await refresh(pair.refreshToken)).status).toBe(401);
  });
});

describe("Bot 会话 RPC 只认 access token", () => {
  it("access ⇒ 身份；refresh ⇒ null；轮换后旧 access ⇒ null", async () => {
    // SessionRpc 读真实时钟：签发时刻对齐到现在。
    now = Date.now();
    const rpc = new SessionRpc(createExecutionContext(), runtime);
    const pair = await login();
    await expect(rpc.verifySession({ bearer: pair.accessToken }, NO_TRACE)).resolves.toMatchObject({
      userId: pair.user.userId,
      client: "mobile",
    });
    await expect(rpc.verifySession({ bearer: pair.refreshToken }, NO_TRACE)).resolves.toBeNull();
    const next = await rotated(pair.refreshToken);
    await expect(rpc.verifySession({ bearer: pair.accessToken }, NO_TRACE)).resolves.toBeNull();
    await expect(rpc.verifySession({ bearer: next.accessToken }, NO_TRACE)).resolves.toMatchObject({
      userId: pair.user.userId,
    });
  });
});

describe("会话结束后 refresh 失败", () => {
  it("主动退出（DELETE /auth/session 用 access）⇒ access 与 refresh 都失效", async () => {
    const pair = await login();
    expect(
      (await request("/auth/session", { method: "DELETE", token: pair.accessToken })).status,
    ).toBe(204);
    expect((await me(pair.accessToken)).status).toBe(401);
    expect((await refresh(pair.refreshToken)).status).toBe(401);
  });

  it("在设备管理里撤销这台设备 ⇒ 它的 refresh 立即失败", async () => {
    const device = installation();
    const target = await login(device);
    const wallet = target.user.walletAddress;
    expect(wallet).toBeTruthy();
    const devices = await (
      await request("/me/devices", { token: target.accessToken })
    ).json<{ items: { deviceId: string; generation: number }[] }>();
    const current = devices.items[0];
    if (!current) throw new Error("device missing");
    const revoked = await request(
      `/me/devices/${current.deviceId}?generation=${current.generation}`,
      { method: "DELETE", token: target.accessToken },
    );
    expect(revoked.status).toBe(200);
    expect((await refresh(target.refreshToken)).status).toBe(401);
  });
});
