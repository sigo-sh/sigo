import { listDurableObjectIds, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { installKek } from "../tests/testing/ownerKit";
import type { BotOwner } from "./owner/BotOwner";
import { createOwnerStores } from "./owner/ownerStores";

const ORIGIN = "https://bot.testnet.sigla.pro";
const ALICE = {
  token: "a".repeat(43),
  userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  wallet: "0x" + "a".repeat(40),
};
const BOB = { token: "b".repeat(43), userId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" };
const SERVER_DOWN_TOKEN = "d".repeat(43);

function call(path: string, init: { method?: string; token?: string; body?: unknown } = {}) {
  return exports.default.fetch(
    new Request(ORIGIN + "/v1" + path, {
      method: init.method ?? "GET",
      headers: {
        ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    }),
  );
}

async function configure(paused = false) {
  await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused }));
}

function ownerStub(userId: string) {
  return env.BOT_OWNER.getByName(userId) as unknown as DurableObjectStub<BotOwner>;
}

/** 直接在所有者 DO 的存储上建 bot（`POST /bots` 的覆盖在 chat.integration.test.ts）。 */
async function createBot(userId: string, name = "Scout"): Promise<string> {
  return runInDurableObject(ownerStub(userId), (_instance, state) =>
    createOwnerStores(state.storage).bots.create({
      name,
      instructions: "",
      avatar: { shape: "coin", color: "blue" },
      templateKey: null,
      templateVersion: null,
    }),
  ).then((bot) => bot.botId);
}

async function ticketFor(token: string, bot: string): Promise<string> {
  const response = await call("/ws-ticket", { method: "POST", token, body: { bot } });
  expect(response.status).toBe(201);
  return (await response.json<{ ticket: string }>()).ticket;
}

function upgrade(query: string) {
  return exports.default.fetch(
    new Request(`${ORIGIN}/v1/ws?${query}`, { headers: { Upgrade: "websocket" } }),
  );
}

/** 收下一条指定类型的协议帧。 */
function nextFrame(ws: WebSocket, type: string): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    ws.addEventListener("message", function listener(event) {
      const frame = JSON.parse(String(event.data)) as Record<string, unknown>;
      if (frame["type"] !== type) return;
      ws.removeEventListener("message", listener);
      resolve(frame);
    });
  });
}

// `/ws-ticket` 用 KEK 派生的 key 给 ticket 加 MAC（SIGLA-1666）。
beforeAll(installKek);

beforeEach(async () => {
  await configure();
});

afterEach(async () => {
  await env.BOT_CONFIG.delete("paused");
});

describe("GET /me", () => {
  it("无 Bearer / 坏 Bearer → 401", async () => {
    expect((await call("/me")).status).toBe(401);
    const bad = await call("/me", { token: "!".repeat(43) });
    expect(bad.status).toBe(401);
    expect(bad.headers.get("WWW-Authenticate")).toBe("Bearer");
    expect(await bad.json()).toEqual({ error: "SESSION_INVALID" });
  });

  it("全局 paused → paused", async () => {
    await configure(true);
    expect(await (await call("/me", { token: ALICE.token })).json()).toEqual({
      status: "paused",
    });
  });

  it("KV 缺键 fail-closed：缺 paused 视为暂停", async () => {
    await env.BOT_CONFIG.delete("paused");
    expect(await (await call("/me", { token: ALICE.token })).json()).toEqual({
      status: "paused",
    });
  });

  it("没有白名单：任何持有效会话的人都可用（SIGLA-1666）", async () => {
    await env.BOT_CONFIG.put("allowlist", JSON.stringify({ v: 1, userIds: [] }));
    expect(await (await call("/me", { token: ALICE.token })).json()).toMatchObject({
      status: "ok",
    });
  });

  it("KV 读抛错（值不是 JSON）fail-closed", async () => {
    await env.BOT_CONFIG.put("paused", "{not json");
    expect(await (await call("/me", { token: ALICE.token })).json()).toEqual({
      status: "paused",
    });
  });

  it("可用 → ok + 所有者状态；DO 首次访问跑迁移并写 owner 行，之后每次刷新 last_connected_at", async () => {
    const response = await call("/me", { token: ALICE.token });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: "ok",
      owner: { status: "active", purgeAt: null, keyFailures: null, modelAccess: "hosted" },
    });

    const first = await runInDurableObject(ownerStub(ALICE.userId), (_i, state) => ({
      versions: state.storage.sql
        .exec<{
          namespace: string;
          version: number;
        }>("SELECT namespace, version FROM schema_migrations ORDER BY rowid")
        .toArray(),
      owner: createOwnerStores(state.storage).owner.get(),
    }));
    expect(first.versions).toEqual([
      { namespace: "outbox", version: 1 },
      { namespace: "bot", version: 1 },
      { namespace: "bot", version: 2 },
      { namespace: "bot", version: 3 },
      { namespace: "execution_target", version: 1 },
      { namespace: "model_access", version: 1 },
      { namespace: "skills", version: 1 },
      { namespace: "connectors", version: 1 },
      { namespace: "routines", version: 1 },
      { namespace: "routines", version: 2 },
    ]);
    expect(first.owner).toMatchObject({
      userId: ALICE.userId,
      masterAddress: ALICE.wallet,
      status: "active",
    });
    expect(first.owner?.lastConnectedAt).not.toBeNull();

    await runInDurableObject(ownerStub(ALICE.userId), (_i, state) => {
      state.storage.sql.exec("UPDATE bot_owner SET last_connected_at = '2000-01-01T00:00:00.000Z'");
    });
    await call("/me", { token: ALICE.token });
    const again = await runInDurableObject(ownerStub(ALICE.userId), (_i, state) =>
      createOwnerStores(state.storage).owner.get(),
    );
    expect(again?.lastConnectedAt ?? "").toMatch(/^20[1-9]\d-/);
    expect(again?.createdAt).toBe(first.owner?.createdAt);
  });

  it("server 会话 RPC 抛错 → 503（不伪装成会话无效）", async () => {
    const response = await call("/me", { token: SERVER_DOWN_TOKEN });
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "SERVICE_UNAVAILABLE" });
  });

  it("方法不符 → 405", async () => {
    expect((await call("/me", { method: "POST", token: ALICE.token })).status).toBe(405);
  });
});

describe("POST /ws-ticket", () => {
  it("DO 只存 SHA-256、原文只回客户端（Worker 加 MAC）；暂停 / 坏 body / 不属本所有者的 bot 都拒绝", async () => {
    const bot = await createBot(ALICE.userId);
    const ticket = await ticketFor(ALICE.token, bot);
    expect(ticket).toMatch(new RegExp(`^${ALICE.userId}\\.[A-Za-z0-9_-]{43}\\.[A-Za-z0-9_-]{43}$`));

    const rows = await runInDurableObject(ownerStub(ALICE.userId), (_i, state) =>
      state.storage.sql
        .exec<{ ticket_hash: string; bot_id: string }>(
          "SELECT ticket_hash, bot_id FROM bot_ws_tickets",
        )
        .toArray(),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.bot_id).toBe(bot);
    expect(rows[0]?.ticket_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(rows[0]?.ticket_hash).not.toContain(ticket.split(".")[1]);

    expect(
      (await call("/ws-ticket", { method: "POST", token: BOB.token, body: { bot } })).status,
    ).toBe(404);
    expect(
      (await call("/ws-ticket", { method: "POST", token: ALICE.token, body: {} })).status,
    ).toBe(400);
    await configure(true);
    expect(
      (await call("/ws-ticket", { method: "POST", token: ALICE.token, body: { bot } })).status,
    ).toBe(503);
  });
});

describe("WS 升级 /ws?bot=&ticket=", () => {
  it("合法 ticket → 放行到该 bot 的 ThinkChat（连上先推全量线程），并刷新 last_connected_at", async () => {
    const bot = await createBot(ALICE.userId);
    await call("/me", { token: ALICE.token });
    await runInDurableObject(ownerStub(ALICE.userId), (_i, state) => {
      state.storage.sql.exec("UPDATE bot_owner SET last_connected_at = '2000-01-01T00:00:00.000Z'");
    });

    const response = await upgrade(`bot=${bot}&ticket=${await ticketFor(ALICE.token, bot)}`);
    expect(response.status).toBe(101);
    const ws = response.webSocket!;
    const thread = nextFrame(ws, "sigla_thread_sync");
    ws.accept();
    expect(await thread).toMatchObject({ messages: [], mode: "reset" });
    ws.close(1000);

    const owner = await runInDurableObject(ownerStub(ALICE.userId), (_i, state) =>
      createOwnerStores(state.storage).owner.get(),
    );
    expect(owner?.lastConnectedAt ?? "").toMatch(/^20[1-9]\d-/);
  });

  it("ticket 二次使用 → 拒绝", async () => {
    const bot = await createBot(ALICE.userId);
    const ticket = await ticketFor(ALICE.token, bot);
    const first = await upgrade(`bot=${bot}&ticket=${ticket}`);
    expect(first.status).toBe(101);
    first.webSocket!.accept();
    first.webSocket!.close(1000);
    expect((await upgrade(`bot=${bot}&ticket=${ticket}`)).status).toBe(401);
  });

  it("ticket 过期 → 拒绝", async () => {
    const bot = await createBot(ALICE.userId);
    const ticket = await ticketFor(ALICE.token, bot);
    await runInDurableObject(ownerStub(ALICE.userId), (_i, state) => {
      state.storage.sql.exec("UPDATE bot_ws_tickets SET expires_at = '2000-01-01T00:00:00.000Z'");
    });
    expect((await upgrade(`bot=${bot}&ticket=${ticket}`)).status).toBe(401);
  });

  it("bot 不属该所有者 → 拒绝（ticket 绑的 bot ≠ ?bot=，或改前缀路由到别人的 DO）", async () => {
    const mine = await createBot(ALICE.userId, "Mine");
    const other = await createBot(ALICE.userId, "Other");
    const bobs = await createBot(BOB.userId, "Bob");

    expect(
      (await upgrade(`bot=${other}&ticket=${await ticketFor(ALICE.token, mine)}`)).status,
    ).toBe(403);
    expect((await upgrade(`bot=${bobs}&ticket=${await ticketFor(ALICE.token, mine)}`)).status).toBe(
      403,
    );
    const forged = (await ticketFor(ALICE.token, mine)).replace(ALICE.userId, BOB.userId);
    expect((await upgrade(`bot=${bobs}&ticket=${forged}`)).status).toBe(401);
  });

  it("伪造前缀 / 去掉 MAC → Worker 401，不为该名字实例化 DO（白名单取消后由 MAC 挡，SIGLA-1666）", async () => {
    const bot = await createBot(ALICE.userId);
    const ticket = await ticketFor(ALICE.token, bot);
    const stranger = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    expect(
      (await upgrade(`bot=${bot}&ticket=${ticket.replace(ALICE.userId, stranger)}`)).status,
    ).toBe(401);
    expect(
      (await upgrade(`bot=${bot}&ticket=${ticket.split(".").slice(0, 2).join(".")}`)).status,
    ).toBe(401);
    const ids = await listDurableObjectIds(env.BOT_OWNER);
    expect(ids.map(String)).not.toContain(String(env.BOT_OWNER.idFromName(stranger)));
  });

  it("缺 ticket / 非 upgrade / 签发后全局暂停 → 拒绝", async () => {
    const bot = await createBot(ALICE.userId);
    expect((await upgrade(`bot=${bot}`)).status).toBe(401);
    expect((await call(`/ws?bot=${bot}`)).status).toBe(426);

    const ticket = await ticketFor(ALICE.token, bot);
    await configure(true);
    expect((await upgrade(`bot=${bot}&ticket=${ticket}`)).status).toBe(503);
  });
});
