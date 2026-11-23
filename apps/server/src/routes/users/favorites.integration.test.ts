import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createServerApp } from "../../app";
import type { Env } from "../../bindings";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- Cloudflare 测试 binding 的类型扩展
  namespace Cloudflare {
    interface Env {
      USER_TEST_MIGRATIONS: D1Migration[];
    }
  }
}

const app = createServerApp({ now: () => Date.parse("2026-10-27T08:00:00Z") });
const permit = { limit: async () => ({ success: true }) };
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

function request(path: string, token?: string, body?: unknown) {
  return app.request(
    "/api/user/v1" + path,
    {
      method: body === undefined ? "GET" : "POST",
      headers: {
        ...(token ? { Authorization: "Bearer " + token } : {}),
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    runtime,
  );
}

async function login(wallet = privateKeyToAccount(generatePrivateKey())) {
  const challenge = await (
    await request("/auth/challenges", undefined, {
      walletAddress: wallet.address,
    })
  ).json<{ challengeId: string; message: string }>();
  const response = await request("/auth/session", undefined, {
    challengeId: challenge.challengeId,
    signature: await wallet.signMessage({ message: challenge.message }),
  });
  expect(response.status).toBe(200);
  return (await response.json<{ accessToken: string }>()).accessToken;
}

function operation(marketKey: string, selected: boolean, baseVersion = 0, marketType = "perps") {
  return { id: crypto.randomUUID(), marketType, marketKey, selected, baseVersion };
}

async function sync(token: string, operations: ReturnType<typeof operation>[]) {
  return request("/me/favorites/sync", token, { network: "testnet", operations });
}

beforeEach(async () => {
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  await applyD1Migrations(env.USER_DB, env.USER_TEST_MIGRATIONS);
  // 资料读面的关注计数在 SOCIAL_DB（SIGLA-1933）。
  await applyD1Migrations(env.SOCIAL_DB, env.SOCIAL_TEST_MIGRATIONS);
});

describe("用户收藏公开接口", () => {
  it("拒绝越权、畸形操作和超量批次；请求重试不能改写操作原文", async () => {
    const token = await login();
    expect((await request("/me/favorites?network=testnet")).status).toBe(401);
    const change = operation("BTC", true);
    expect((await sync(token, [change])).status).toBe(200);
    expect((await sync(token, [{ ...change, selected: false }])).status).toBe(400);
    expect(
      (
        await request("/me/favorites/sync", token, {
          network: "testnet",
          operations: [{ ...change, userId: crypto.randomUUID() }],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await sync(
          token,
          Array.from({ length: 21 }, () => operation("BTC", true)),
        )
      ).status,
    ).toBe(400);
    expect((await request("/me/favorites?network=wrong", token)).status).toBe(400);
  });

  it("收藏交易员只接受小写完整 0x 地址", async () => {
    const token = await login();
    const address = "0x" + "a".repeat(40);
    expect((await sync(token, [operation(address, true, 0, "trader")])).status).toBe(200);
    for (const marketKey of [address.toUpperCase(), address.slice(0, 41), "0x9893", "BTC"]) {
      expect((await sync(token, [operation(marketKey, true, 0, "trader")])).status).toBe(400);
    }
  });

  it("两安装按项合并；同项旧修改保留云端新状态，重试不会覆盖后来的取消", async () => {
    const wallet = privateKeyToAccount(generatePrivateKey());
    const first = await login(wallet);
    const second = await login(wallet);
    const added = operation("BTC", true);
    expect((await sync(first, [added])).status).toBe(200);
    expect(await (await sync(second, [operation("BTC", true)])).json()).toMatchObject({
      results: [{ status: "converged", item: { selected: true, version: 1 } }],
    });
    expect((await sync(second, [operation("SOL", true)])).status).toBe(200);
    expect((await sync(second, [operation("BTC", false, 1)])).status).toBe(200);
    expect((await sync(second, [operation("BTC", true, 2)])).status).toBe(200);

    const stale = await sync(first, [operation("BTC", false, 1), operation("HYPE", true)]);
    expect(await stale.json()).toMatchObject({
      results: [
        { status: "conflict", item: { marketKey: "BTC", selected: true, version: 3 } },
        { status: "applied", item: { marketKey: "HYPE", selected: true, version: 1 } },
      ],
    });
    expect((await sync(second, [operation("BTC", false, 3)])).status).toBe(200);
    expect((await sync(first, [added])).status).toBe(200);

    const snapshot = await request("/me/favorites?network=testnet", first);
    expect(await snapshot.json()).toMatchObject({
      items: [
        { marketKey: "BTC", selected: false, version: 4 },
        { marketKey: "HYPE", selected: true },
        { marketKey: "SOL", selected: true },
      ],
    });
    const other = await login();
    expect(await (await request("/me/favorites?network=testnet", other)).json()).toMatchObject({
      items: [],
    });
    expect(await (await request("/me/favorites?network=mainnet", first)).json()).toMatchObject({
      items: [],
    });
  });
});
