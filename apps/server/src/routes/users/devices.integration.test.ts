import { applyD1Migrations, createExecutionContext, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { NO_TRACE } from "@sigla/observability/testing";

import { createServerApp } from "../../app";
import type { Env } from "../../bindings";
import { SessionRpc } from "./sessionRpc";

/** apps/bot `SessionRevokeRpc` 的替身（tests/fakeBot.js）：读回收到的推送、拨成抛错。 */
const bot = () =>
  (env as unknown as { BOT_SESSIONS: unknown }).BOT_SESSIONS as {
    closedSessionsOf(userId: string): Promise<string[]>;
    setFailing(value: boolean): Promise<void>;
  };

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- Cloudflare 测试 binding 的类型扩展
  namespace Cloudflare {
    interface Env {
      USER_TEST_MIGRATIONS: D1Migration[];
      NOTIFICATION_TEST_MIGRATIONS: D1Migration[];
    }
  }
}

const app = createServerApp();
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

function request(path: string, token?: string, method = "GET", body?: unknown) {
  return app.request(
    "/api/user/v1" + path,
    {
      method,
      headers: {
        ...(token ? { Authorization: "Bearer " + token } : {}),
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    },
    runtime,
  );
}

async function login(
  wallet = privateKeyToAccount(generatePrivateKey()),
  device?: ReturnType<typeof installation>,
) {
  const proof = await (
    await request("/auth/challenges", undefined, "POST", { walletAddress: wallet.address })
  ).json<{ challengeId: string; message: string }>();
  return (
    await (
      await request("/auth/session", undefined, "POST", {
        challengeId: proof.challengeId,
        signature: await wallet.signMessage({ message: proof.message }),
        ...(device ? { installation: device } : {}),
      })
    ).json<{ accessToken: string }>()
  ).accessToken;
}

function installation() {
  return { installationId: crypto.randomUUID(), name: "iPhone", platform: "ios", system: "iOS 26" };
}

async function subscribe(token: string, installationId: string) {
  const response = await app.request(
    "/api/notifications/v1/subscriptions",
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        installationId,
        token: `ExpoPushToken[${installationId}]`,
        platform: "ios",
        locale: "en-US",
        kind: "bot",
      }),
    },
    runtime,
  );
  expect(response.status).toBe(201);
  return response.json<{ subscriptionId: string; managementSecret: string }>();
}

beforeEach(async () => {
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  await applyD1Migrations(env.USER_DB, env.USER_TEST_MIGRATIONS);
  // 资料读面的关注计数在 SOCIAL_DB（SIGLA-1933）。
  await applyD1Migrations(env.SOCIAL_DB, env.SOCIAL_TEST_MIGRATIONS);
  await applyD1Migrations(env.NOTIFICATION_DB, env.NOTIFICATION_TEST_MIGRATIONS);
});

describe("登录设备公开接口", () => {
  it("较早登录的兑换迟到时，不能替换同安装已完成的新登录", async () => {
    const wallet = privateKeyToAccount(generatePrivateKey());
    const device = installation();
    async function proof() {
      const challenge = await (
        await request("/auth/challenges", undefined, "POST", { walletAddress: wallet.address })
      ).json<{ challengeId: string; message: string }>();
      return {
        challengeId: challenge.challengeId,
        signature: await wallet.signMessage({ message: challenge.message }),
        installation: device,
      };
    }
    const earlier = await proof();
    const later = await proof();
    const newest = await (
      await request("/auth/session", undefined, "POST", later)
    ).json<{ accessToken: string }>();
    expect((await request("/auth/session", undefined, "POST", earlier)).status).toBe(401);
    expect((await request("/me", newest.accessToken)).status).toBe(200);
  });
  it("普通资料退出再登录保留推送，设备列表支持继续分页且没有遗漏", async () => {
    const wallet = privateKeyToAccount(generatePrivateKey());
    const current = installation();
    const first = await login(wallet, current);
    const push = await subscribe(first, current.installationId);
    await request("/auth/session", first, "DELETE");
    const second = await login(wallet, current);
    const status = await app.request(
      `/api/notifications/v1/subscriptions/${push.subscriptionId}`,
      { headers: { Authorization: `Bearer ${push.managementSecret}` } },
      runtime,
    );
    expect(await status.json()).toMatchObject({ active: true });
    for (let index = 0; index < 50; index += 1) await login(wallet, installation());
    const page = await (
      await request("/me/devices", second)
    ).json<{ items: { deviceId: string; current: boolean }[]; nextCursor: string | null }>();
    expect(page.items).toHaveLength(50);
    expect(page.items[0]?.current).toBe(true);
    expect(page.nextCursor).toBeTypeOf("string");
    const rest = await (
      await request(`/me/devices?cursor=${page.nextCursor}`, second)
    ).json<typeof page>();
    expect(rest.items).toHaveLength(1);
    expect(rest.nextCursor).toBeNull();
    expect(new Set([...page.items, ...rest.items].map((device) => device.deviceId)).size).toBe(51);
  });
  it("兑换新会话时原子登记安装并替换该安装旧会话", async () => {
    const wallet = privateKeyToAccount(generatePrivateKey());
    const device = installation();
    const first = await login(wallet, device);
    expect(await (await request("/me/devices", first)).json()).toMatchObject({
      items: [{ current: true, generation: 1 }],
    });
    const second = await login(wallet, device);
    expect((await request("/me", first)).status).toBe(401);
    expect(await (await request("/me/devices", second)).json()).toMatchObject({
      items: [{ current: true, generation: 2 }],
    });
  });
  it("推送清理失败时不宣称完成，恢复服务后可幂等重试收口", async () => {
    const wallet = privateKeyToAccount(generatePrivateKey());
    const first = await login(wallet);
    const target = await (
      await request("/me/devices/current", first, "POST", installation())
    ).json<{ deviceId: string; generation: number }>();
    const second = await login(wallet);
    await request("/me/devices/current", second, "POST", installation());
    const { NOTIFICATION_DB: _missing, ...unavailable } = runtime;
    const path = `/me/devices/${target.deviceId}?generation=${target.generation}`;
    const failed = await app.request(
      `/api/user/v1${path}`,
      { method: "DELETE", headers: { Authorization: `Bearer ${second}` } },
      unavailable,
    );
    expect(failed.status).toBe(500);
    expect(await (await request("/me/devices", second)).json()).toMatchObject({
      items: expect.arrayContaining([
        expect.objectContaining({ deviceId: target.deviceId, status: "revoking" }),
      ]),
    });
    expect(
      await (
        await request(
          `/me/devices/${target.deviceId}/revocation?generation=${target.generation}`,
          second,
        )
      ).json(),
    ).toEqual({ status: "revoking" });
    expect(await (await request(path, second, "DELETE")).json()).toEqual({ status: "revoked" });
  });
  it("撤销即推 bot 关掉该设备会话的连接，并只关闭目标安装该用户的推送；旧代重试不伤新登录", async () => {
    const wallet = privateKeyToAccount(generatePrivateKey());
    const first = await login(wallet);
    const target = installation();
    const device = await (
      await request("/me/devices/current", first, "POST", target)
    ).json<{ deviceId: string; generation: number }>();
    const second = await login(wallet);
    const elsewhere = installation();
    await request("/me/devices/current", second, "POST", elsewhere);
    const another = await login();
    await request("/me/devices/current", another, "POST", target);
    const mine = await subscribe(first, target.installationId);
    const otherDevice = await subscribe(second, elsewhere.installationId);
    const otherUser = await subscribe(another, target.installationId);
    const rpc = new SessionRpc(createExecutionContext(), runtime);
    const session = await rpc.verifySession({ bearer: first }, NO_TRACE);
    const kept = await rpc.verifySession({ bearer: second }, NO_TRACE);
    if (!session?.sessionId || !kept?.sessionId) throw new Error("session missing");
    expect(
      await (
        await request(
          `/me/devices/${device.deviceId}?generation=${device.generation}`,
          second,
          "DELETE",
        )
      ).json(),
    ).toEqual({ status: "revoked" });
    const pushed = await bot().closedSessionsOf(session.userId);
    expect(pushed).toContain(session.sessionId);
    expect(pushed).not.toContain(kept.sessionId);
    expect(
      await rpc.verifySessionReference(
        { userId: session.userId, sessionId: session.sessionId },
        NO_TRACE,
      ),
    ).toBe(false);
    for (const [subscription, active] of [
      [mine, false],
      [otherDevice, true],
      [otherUser, true],
    ] as const) {
      const response = await app.request(
        `/api/notifications/v1/subscriptions/${subscription.subscriptionId}`,
        { headers: { Authorization: `Bearer ${subscription.managementSecret}` } },
        runtime,
      );
      expect(await response.json()).toMatchObject({ active });
    }
    expect(
      await (
        await request(
          `/me/devices/${device.deviceId}/revocation?generation=${device.generation}`,
          second,
        )
      ).json(),
    ).toEqual({ status: "revoked" });
    const fresh = await login(wallet);
    await request("/me/devices/current", fresh, "POST", target);
    const freshPush = await subscribe(fresh, target.installationId);
    expect(
      (
        await request(
          `/me/devices/${device.deviceId}?generation=${device.generation}`,
          second,
          "DELETE",
        )
      ).status,
    ).toBe(404);
    const response = await app.request(
      `/api/notifications/v1/subscriptions/${freshPush.subscriptionId}`,
      { headers: { Authorization: `Bearer ${freshPush.managementSecret}` } },
      runtime,
    );
    expect(await response.json()).toMatchObject({ active: true });
  });
  it("推 bot 失败（入口抛错 / 未绑定）时撤销与登出照常成功，会话已失效", async () => {
    const wallet = privateKeyToAccount(generatePrivateKey());
    const first = await login(wallet);
    const device = await (
      await request("/me/devices/current", first, "POST", installation())
    ).json<{ deviceId: string; generation: number }>();
    const second = await login(wallet);
    const rpc = new SessionRpc(createExecutionContext(), runtime);
    const session = await rpc.verifySession({ bearer: first }, NO_TRACE);
    if (!session?.sessionId) throw new Error("session missing");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await bot().setFailing(true);
    try {
      const revoked = await request(
        `/me/devices/${device.deviceId}?generation=${device.generation}`,
        second,
        "DELETE",
      );
      expect(revoked.status).toBe(200);
      expect(
        await rpc.verifySessionReference(
          { userId: session.userId, sessionId: session.sessionId },
          NO_TRACE,
        ),
      ).toBe(false);
      expect(await bot().closedSessionsOf(session.userId)).toEqual([]);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("bot_session_close_unconfirmed"));
    } finally {
      await bot().setFailing(false);
    }
    const { BOT_SESSIONS: _unbound, ...withoutBot } = runtime;
    const loggedOut = await app.request(
      "/api/user/v1/auth/session",
      { method: "DELETE", headers: { Authorization: `Bearer ${second}` } },
      withoutBot,
    );
    expect(loggedOut.status).toBe(204);
    expect((await request("/me", second)).status).toBe(401);
  });
  it("同用户同安装只保留新会话；远程撤销不影响其他安装或同安装其他用户", async () => {
    const wallet = privateKeyToAccount(generatePrivateKey());
    const first = await login(wallet);
    const firstDevice = installation();
    const enrolled = await request("/me/devices/current", first, "POST", firstDevice);
    expect(enrolled.status).toBe(200);
    const { deviceId } = await enrolled.json<{ deviceId: string }>();
    const replacement = await login(wallet);
    expect((await request("/me/devices/current", replacement, "POST", firstDevice)).status).toBe(
      200,
    );
    expect((await request("/me", first)).status).toBe(401);
    const second = await login(wallet);
    expect((await request("/me/devices/current", second, "POST", installation())).status).toBe(200);
    const other = await login();
    expect((await request("/me/devices/current", other, "POST", firstDevice)).status).toBe(200);
    expect(await (await request("/me/devices", replacement)).json()).toMatchObject({
      items: [
        expect.objectContaining({ deviceId, current: true }),
        expect.objectContaining({ current: false }),
      ],
    });
    expect((await request(`/me/devices/${deviceId}?generation=2`, other, "DELETE")).status).toBe(
      404,
    );
    const revoked = await request(`/me/devices/${deviceId}?generation=2`, second, "DELETE");
    expect(revoked.status).toBe(200);
    expect((await request("/me", replacement)).status).toBe(401);
    expect((await request("/me", second)).status).toBe(200);
    expect((await request("/me", other)).status).toBe(200);
  });
});
