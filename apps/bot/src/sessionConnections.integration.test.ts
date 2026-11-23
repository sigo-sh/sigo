// 登录会话撤销与 Bot 连接（SIGLA-1906，ADR-0310）：撤销由 server 推送立即生效，推送丢了由每条消息的兜底复验收口；
// 空闲连接不再挂周期续租。
import { createExecutionContext, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { BOT_WS_CLOSE } from "@sigla/bot/server";
import { NO_TRACE } from "@sigla/observability/testing";

import { kernelOf } from "../tests/testing/ownerKernel";
import {
  call,
  Client,
  createBot,
  installKek,
  openAccess,
  ownerStub,
} from "../tests/testing/ownerKit";
import type { Env } from "./bindings";
import { SessionRevokeRpc } from "./routes/sessionRevokeRpc";

const USER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const SESSION = "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbb1";
/** 同一所有者的另一个会话（fakeServer）：撤 SESSION 时不该被牵连。 */
const OTHER = { token: "Bb".repeat(21) + "B", userId: USER_ID };
const OTHER_SESSION = "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbb2";
const server = () =>
  env.SERVER as unknown as {
    setSessionActive(sessionId: string, active: boolean): Promise<void>;
    setSessionVerificationAvailable(sessionId: string, available: boolean): Promise<void>;
    referenceChecksOf(sessionId: string): Promise<number>;
  };
const revoker = () => new SessionRevokeRpc(createExecutionContext(), env as unknown as Env);
const clients: Client[] = [];

async function open(bot: string, account?: typeof OTHER): Promise<Client> {
  const client = await Client.open(bot, account);
  if (typeof client === "number") throw new Error(`upgrade failed: ${client}`);
  clients.push(client);
  return client;
}

beforeAll(installKek);
afterEach(async () => {
  for (const client of clients.splice(0)) client.close();
  await server().setSessionActive(SESSION, true);
  await server().setSessionActive(OTHER_SESSION, true);
  await server().setSessionVerificationAvailable(SESSION, true);
});

describe("登录会话撤销与 Bot 连接", () => {
  it("验证服务失败返回暂不可用，不伪装成用户会话失效", async () => {
    await openAccess();
    const bot = await createBot();
    await server().setSessionVerificationAvailable(SESSION, false);
    expect(await Client.open(bot)).toBe(503);
  });

  it("撤销推送：该会话的连接 1 秒内以 SESSION_INVALID 关闭，同所有者别的会话不受影响", async () => {
    await openAccess();
    const bot = await createBot();
    const revoked = await open(bot);
    const kept = await open(bot, OTHER);
    await server().setSessionActive(SESSION, false);
    await revoker().closeSessions({ userId: USER_ID, sessionIds: [SESSION] }, NO_TRACE);
    await revoked.until(() => revoked.closed, 1_000);
    expect(revoked.closed?.code).toBe(BOT_WS_CLOSE.sessionInvalid);
    expect(kept.closed).toBeNull();
  });

  it("推送丢了：空闲连接不被周期复验，下一条消息进来时复验拒绝并断开", async () => {
    await openAccess();
    const bot = await createBot();
    const client = await open(bot);
    const checks = await server().referenceChecksOf(SESSION);
    await server().setSessionActive(SESSION, false);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await server().referenceChecksOf(SESSION)).toBe(checks);
    expect(client.closed).toBeNull();
    client.send("r1", "hi");
    await client.until(() => client.closed);
    expect(client.closed?.code).toBe(BOT_WS_CLOSE.sessionInvalid);
  });

  it("在连的聊天连接不挂任何周期 schedule（空闲不唤醒 DO）", async () => {
    await openAccess();
    const bot = await createBot();
    await open(bot);
    const intervals = await runInDurableObject(ownerStub(), (instance) =>
      (
        kernelOf(instance) as unknown as {
          scheduler: { scheduler: { list(c: { type: string }): Promise<unknown[]> } };
        }
      ).scheduler.scheduler.list({ type: "interval" }),
    );
    expect(intervals).toEqual([]);
  });

  it("旧版留下的 15 s 续租 interval（回调已删）被撤掉，不再空转唤醒 DO", async () => {
    await openAccess();
    type Scheduler = {
      every(seconds: number, callback: string): Promise<unknown>;
      list(c: { type: string }): Promise<{ callback: string }[]>;
    };
    const owner = (instance: unknown) =>
      kernelOf(instance) as unknown as {
        scheduler: { scheduler: Scheduler; retireLegacy(): Promise<void> };
      };
    // 造一条旧版 job：先用已注册回调排一条 interval，再把回调名改成已删的 `checkSessionConnections`
    await runInDurableObject(ownerStub(), async (instance, state) => {
      await owner(instance).scheduler.scheduler.every(15, "sweepDesktopNodes");
      state.storage.sql.exec(
        "UPDATE cf_agents_jobs SET fn = 'checkSessionConnections' WHERE fn = 'sweepDesktopNodes'",
      );
    });
    const callbacks = () =>
      runInDurableObject(ownerStub(), async (instance) =>
        (await owner(instance).scheduler.scheduler.list({ type: "interval" })).map(
          (schedule) => schedule.callback,
        ),
      );
    expect(await callbacks()).toEqual(["checkSessionConnections"]);
    await runInDurableObject(ownerStub(), (instance) => owner(instance).scheduler.retireLegacy());
    expect(await callbacks()).toEqual([]);
  });

  it("推送入口只认 UUID 所有者：形状不对直接拒、不建 DO；空会话列表不做事", async () => {
    await expect(
      revoker().closeSessions({ userId: "not-a-user", sessionIds: [SESSION] }, NO_TRACE),
    ).rejects.toThrow();
    await expect(
      revoker().closeSessions({ userId: USER_ID, sessionIds: [] }, NO_TRACE),
    ).resolves.toBeUndefined();
  });

  it("宽进（ADR-0319 §4）：调用方多带一个本版不认识的字段，照常关连接、不拒", async () => {
    await openAccess();
    const bot = await createBot();
    const revoked = await open(bot);
    await server().setSessionActive(SESSION, false);
    const fromNewerServer = { userId: USER_ID, sessionIds: [SESSION], reason: "logout" };
    await revoker().closeSessions(fromNewerServer, NO_TRACE);
    await revoked.until(() => revoked.closed, 1_000);
    expect(revoked.closed?.code).toBe(BOT_WS_CLOSE.sessionInvalid);
  });

  it("已签发的票据不能在会话撤销后建立连接", async () => {
    await openAccess();
    const bot = await createBot();
    const ticket = await (
      await call("/ws-ticket", { method: "POST", body: { bot } })
    ).json<{ ticket: string }>();
    await server().setSessionActive(SESSION, false);
    const response = await import("cloudflare:workers").then(({ exports }) =>
      exports.default.fetch(
        new Request(`https://bot.testnet.sigla.pro/v1/ws?bot=${bot}&ticket=${ticket.ticket}`, {
          headers: { Upgrade: "websocket" },
        }),
      ),
    );
    expect(response.status).toBe(401);
  });
});
