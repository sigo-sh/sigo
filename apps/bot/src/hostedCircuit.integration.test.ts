// 托管熔断（SIGLA-1951，ADR-0239 §8）：KV `hostedCircuit` 熔断 → 托管所有者聊天被拒 `hosted_unavailable`、不产生 Run，BYOK 照常；
// 熔断标记读失败 / 形状不对 fail-closed、缺键（cron 还没判过）放行；熔断期间托管 Routine 不生效、模板仍可启用；聚合 cron 在当日
// 托管总花费达到平台日预算时置位，次日 / 预算调高后解除，状态翻转投飞书。出站 provider 请求落到 `@sigla/bot/testing` 的替身；
// 所有者用 fakeServer 的「k」账户。
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { type Run } from "@sigla/bot/server";
import { fakeApiKey } from "@sigla/model-access/testing";

import { disconnectCredentials } from "../tests/testing/credentialKit";
import { LOCAL_KEK } from "../tests/testing/ownerKit";
import { isThreadFrame, mergedThread } from "../tests/testing/threadFrames";
import type { BotOwner } from "./owner/BotOwner";
import { createOwnerStores } from "./owner/ownerStores";
import { ROUTINE_FIRE_CALLBACK } from "./owner/routineAlarms";
import { runHostedBudgetCheck } from "./platform/hostedCircuit";
import type { AnalyticsSqlPort } from "./platform/redline";

const ORIGIN = "https://bot.testnet.sigla.pro";
const OWNER = { token: "k".repeat(43), userId: "34343434-3434-4343-8343-343434343434" };
const CIRCUIT_KEY = "hostedCircuit";

type Frame = Record<string, unknown>;

function call(path: string, init: { method?: string; body?: unknown } = {}) {
  return exports.default.fetch(
    new Request(ORIGIN + "/v1" + path, {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bearer ${OWNER.token}`,
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    }),
  );
}

function ownerStub() {
  return env.BOT_OWNER.getByName(OWNER.userId) as unknown as DurableObjectStub<BotOwner>;
}

async function installSecret(binding: unknown, value: string): Promise<void> {
  const admin = await (
    binding as Record<string, () => Promise<{ create(value: string): Promise<string> }>>
  )["SecretsStoreSecret::admin_api"]!();
  await admin.create(value).catch(() => undefined);
}

/** cron 写的熔断标记（形状同 `HostedCircuitStateSchema`）。 */
async function setCircuit(paused: boolean): Promise<void> {
  await env.BOT_CONFIG.put(
    CIRCUIT_KEY,
    JSON.stringify({
      v: 1,
      paused,
      day: new Date().toISOString().slice(0, 10),
      spentUsd: paused ? "31" : "1",
      budgetUsd: "30",
      checkedAt: new Date().toISOString(),
    }),
  );
}

async function createBot(): Promise<string> {
  const response = await call("/bots", { method: "POST", body: { name: "Scout" } });
  expect(response.status).toBe(201);
  return (await response.json<{ bot: { botId: string } }>()).bot.botId;
}

function runsOf(botId: string): Promise<Run[]> {
  return runInDurableObject(ownerStub(), (_i, state) =>
    createOwnerStores(state.storage).runs.listByBot(botId, 50),
  );
}

async function modelAccess(): Promise<{ mode: string; hostedUnavailable: boolean }> {
  const response = await call("/model-access");
  expect(response.status).toBe(200);
  return response.json();
}

/** 开一条 WS、发一条消息、等 done 帧；回 done 帧与之后的线程快照。 */
async function chat(botId: string, text: string): Promise<{ done: Frame; thread: Frame[] }> {
  const ticket = await call("/ws-ticket", { method: "POST", body: { bot: botId } });
  const { ticket: value } = await ticket.json<{ ticket: string }>();
  const response = await exports.default.fetch(
    new Request(`${ORIGIN}/v1/ws?bot=${botId}&ticket=${value}`, {
      headers: { Upgrade: "websocket" },
    }),
  );
  expect(response.status).toBe(101);
  const ws = response.webSocket!;
  const frames: Frame[] = [];
  ws.addEventListener("message", (event) => frames.push(JSON.parse(String(event.data)) as Frame));
  ws.accept();
  const until = async <T>(probe: () => T | undefined): Promise<T> => {
    const deadline = Date.now() + 10_000;
    for (;;) {
      const found = probe();
      if (found !== undefined) return found;
      if (Date.now() > deadline) throw new Error("timed out waiting for frames");
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  };
  await until(() => frames.find(isThreadFrame));
  ws.send(
    JSON.stringify({
      type: "cf_agent_use_chat_request",
      id: "u1",
      init: {
        method: "POST",
        body: JSON.stringify({
          trigger: "submit-message",
          messages: [{ id: "m-u1", role: "user", parts: [{ type: "text", text }] }],
          sessionToken: OWNER.token,
        }),
      },
    }),
  );
  const done = await until(() =>
    frames.find(
      (f) => f["type"] === "cf_agent_use_chat_response" && f["id"] === "u1" && f["done"] === true,
    ),
  );
  ws.close(1000);
  return { done, thread: mergedThread(frames) as Frame[] };
}

/** 快进时钟：把这条 Routine 的 job 与 `next_fire_at` 拨到「刚到期」，跑一次 alarm（同 hostedRoutine.integration）。 */
async function fastForward(routineId: string): Promise<void> {
  const due = new Date(Date.now() - 1000).toISOString();
  await runInDurableObject(ownerStub(), (_i, state) => {
    const [job] = state.storage.sql
      .exec<{ id: string; payload: string }>(
        "SELECT id, payload FROM cf_agents_jobs WHERE fn = ?",
        ROUTINE_FIRE_CALLBACK,
      )
      .toArray()
      .filter((row) => row.payload.includes(routineId));
    if (job === undefined) throw new Error("routine has no schedule");
    const payload = JSON.parse(job.payload) as { payload: Record<string, unknown> };
    payload.payload["fireAt"] = due;
    state.storage.sql.exec(
      "UPDATE cf_agents_jobs SET time = ?, payload = ? WHERE id = ?",
      Date.parse(due),
      JSON.stringify(payload),
      job.id,
    );
    state.storage.sql.exec(
      "UPDATE routine_routines SET next_fire_at = ? WHERE routine_id = ?",
      due,
      routineId,
    );
  });
  await runDurableObjectAlarm(ownerStub());
}

function runsOfRoutine(routineId: string): Promise<Run[]> {
  return runInDurableObject(ownerStub(), (_i, state) =>
    createOwnerStores(state.storage).runs.listByRoutine(routineId, 50),
  );
}

async function settledRuns(routineId: string, count: number): Promise<Run[]> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const runs = await runsOfRoutine(routineId);
    if (runs.length >= count && runs.every((run) => run.status !== "running")) return runs;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("routine run did not settle");
}

beforeAll(async () => {
  await installSecret(env.CREDENTIAL_KEK, LOCAL_KEK);
  await installSecret(env.HOSTED_DEEPSEEK_API_KEY, fakeApiKey("deepseek", "ok"));
});

beforeEach(async () => {
  await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: false }));
  await env.BOT_CONFIG.delete("hosted");
  await env.BOT_CONFIG.delete(CIRCUIT_KEY);
  const server = env.SERVER as unknown as {
    setStarterGrantsAvailable(userId: string, available: boolean): Promise<void>;
  };
  await server.setStarterGrantsAvailable(OWNER.userId, false);
});

afterEach(async () => {
  const { bots } = await (await call("/bots")).json<{ bots: { botId: string }[] }>();
  for (const bot of bots) await call(`/bots/${bot.botId}`, { method: "DELETE" });
  await disconnectCredentials(call);
  await runInDurableObject(ownerStub(), (_i, state) => {
    state.storage.sql.exec("DELETE FROM bot_allowance_buckets");
    state.storage.sql.exec("DELETE FROM bot_allowance_claims");
  });
  await env.BOT_CONFIG.delete("hosted");
  await env.BOT_CONFIG.delete(CIRCUIT_KEY);
});

describe("托管熔断：聊天提交闸", () => {
  it("熔断 → 托管所有者聊天被拒 hosted_unavailable：不产生 Run、消息不落线程；/model-access 下发 hostedUnavailable", async () => {
    await setCircuit(true);
    const bot = await createBot();
    const { done, thread } = await chat(bot, "hello");
    expect(done).toMatchObject({
      done: true,
      outcome: "error",
      error: true,
      body: "hosted_unavailable",
    });
    expect(done).not.toHaveProperty("resetsAt");
    expect(thread).toEqual([]);
    expect(await runsOf(bot)).toEqual([]);
    expect(await modelAccess()).toMatchObject({ mode: "hosted", hostedUnavailable: true });
  });

  it("熔断期间 BYOK 所有者照常回复", async () => {
    await setCircuit(true);
    const saved = await call("/credentials", {
      method: "POST",
      body: {
        provider: "deepseek",
        apiKey: fakeApiKey("deepseek", "ok"),
      },
    });
    expect(saved.status).toBe(201);
    const bot = await createBot();
    const { done } = await chat(bot, "hello there");
    expect(done).toMatchObject({ outcome: "completed" });
    expect(await runsOf(bot)).toEqual([
      expect.objectContaining({ status: "succeeded", modelAccess: "byok" }),
    ]);
  });

  it("熔断解除（cron 写 paused=false）→ 托管照常回复", async () => {
    await setCircuit(false);
    const bot = await createBot();
    expect((await chat(bot, "hello")).done).toMatchObject({ outcome: "completed" });
    expect((await modelAccess()).hostedUnavailable).toBe(false);
  });

  it("KV 读失败（值不是 JSON）→ 托管 fail-closed", async () => {
    await env.BOT_CONFIG.put(CIRCUIT_KEY, "{not json");
    const bot = await createBot();
    expect((await chat(bot, "hello")).done).toMatchObject({ body: "hosted_unavailable" });
    expect(await runsOf(bot)).toEqual([]);
  });

  it("形状不对 → 托管 fail-closed；缺键（cron 还没判过）→ 放行", async () => {
    await env.BOT_CONFIG.put(CIRCUIT_KEY, JSON.stringify({ v: 1 }));
    const bot = await createBot();
    expect((await chat(bot, "hello")).done).toMatchObject({ body: "hosted_unavailable" });

    await env.BOT_CONFIG.delete(CIRCUIT_KEY);
    expect((await chat(bot, "hello")).done).toMatchObject({ outcome: "completed" });
  });
});

describe("托管熔断：Routine 与模板", () => {
  it("熔断期间模板仍可启用，但托管 Routine 不生效（到点不派活）；解除后下一次到点照常运行", async () => {
    await setCircuit(true);
    const response = await call("/bots/from-template", {
      method: "POST",
      body: { templateKey: "morning_brief", timeZone: "UTC" },
    });
    expect(response.status).toBe(201);
    const { routine } = await response.json<{ routine: { routineId: string } }>();

    await fastForward(routine.routineId);
    expect(await runsOfRoutine(routine.routineId)).toEqual([]);

    await setCircuit(false);
    await fastForward(routine.routineId);
    const [run] = await settledRuns(routine.routineId, 1);
    expect(run).toMatchObject({ source: "routine", status: "succeeded" });
  });
});

/** Analytics SQL 替身：回给定的当日托管花费（micro-USD；null = 当日没有数据点）；记下查询。 */
function fakeSql(spentMicroUsd: number | null) {
  const queries: string[] = [];
  const sql: AnalyticsSqlPort = {
    query: async <T extends Record<string, unknown>>(request: { query: string }) => {
      queries.push(request.query);
      return { data: [{ spent_micro_usd: spentMicroUsd }] as unknown as T[] };
    },
  };
  return { sql, queries };
}

function feishu() {
  const texts: string[] = [];
  const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { content: { text: string } };
    texts.push(body.content.text);
    return Response.json({ code: 0, msg: "success" });
  });
  return { texts, fetcher: fetcher as unknown as typeof fetch };
}

async function circuitState(): Promise<Record<string, unknown> | null> {
  return env.BOT_CONFIG.get(CIRCUIT_KEY, "json");
}

describe("聚合 cron：当日托管总花费对平台日预算", () => {
  const NOV_4 = new Date("2026-11-04T10:05:00.000Z");
  const NOV_5 = new Date("2026-11-05T00:05:00.000Z");

  function check(spentMicroUsd: number | null, now: Date, alerts = feishu()) {
    const { sql, queries } = fakeSql(spentMicroUsd);
    const run = runHostedBudgetCheck({
      sql,
      dataset: "sigla_bot_testnet",
      kv: env.BOT_CONFIG,
      webhook: { url: "https://open.feishu.cn/open-apis/bot/v2/hook/x" },
      env: "testnet",
      now: () => now,
      fetcher: alerts.fetcher,
    });
    return { run, queries, alerts };
  }

  it("只聚合当日 hosted_spend；缺省预算 $30：花费到 $30 即置位并投飞书，状态带判定依据", async () => {
    const { run, queries, alerts } = check(30_000_000, NOV_4);
    expect(await run).toMatchObject({ state: { paused: true }, changed: true, alerted: true });
    expect(queries[0]).toContain("FROM events.analyticsEngine.sigla_bot_testnet");
    expect(queries[0]).toContain("blob1 = 'hosted_spend'");
    expect(queries[0]).toContain("timestamp >= TODAY()");
    expect(await circuitState()).toEqual({
      v: 1,
      paused: true,
      day: "2026-11-04",
      spentUsd: "30",
      budgetUsd: "30",
      checkedAt: NOV_4.toISOString(),
      notifiedPaused: true,
    });
    expect(alerts.texts).toEqual([expect.stringContaining("托管熔断")]);
  });

  it("没到预算 → 不置位、不告警；没有数据点当 0", async () => {
    expect(await check(29_999_999, NOV_4).run).toMatchObject({ alerted: false });
    expect(await circuitState()).toMatchObject({ paused: false, spentUsd: "29.999999" });
    expect(await check(null, NOV_4).run).toMatchObject({ alerted: false });
    expect(await circuitState()).toMatchObject({ paused: false, spentUsd: "0" });
  });

  it("次日（新一天的花费从 0 起）→ 解除并投飞书；状态不变不重复告警", async () => {
    await check(31_000_000, NOV_4).run;
    const stillPaused = check(32_000_000, NOV_4);
    expect(await stillPaused.run).toMatchObject({
      state: { paused: true },
      changed: false,
      alerted: false,
    });
    expect(stillPaused.alerts.texts).toEqual([]);

    const nextDay = check(0, NOV_5);
    expect(await nextDay.run).toMatchObject({
      state: { paused: false },
      changed: true,
      alerted: true,
    });
    expect(await circuitState()).toMatchObject({ paused: false, day: "2026-11-05" });
    expect(nextDay.alerts.texts).toEqual([expect.stringContaining("解除")]);
  });

  it("预算调高（KV hosted.dailyBudgetUsd）→ 下一次判定即解除", async () => {
    await check(31_000_000, NOV_4).run;
    expect(await circuitState()).toMatchObject({ paused: true });
    await env.BOT_CONFIG.put("hosted", JSON.stringify({ v: 1, dailyBudgetUsd: "45" }));
    expect(await check(31_000_000, NOV_4).run).toMatchObject({
      state: { paused: false },
      changed: true,
    });
    expect(await circuitState()).toMatchObject({ paused: false, budgetUsd: "45" });
  });

  it("预算设 0 = 只关托管的开关", async () => {
    await env.BOT_CONFIG.put("hosted", JSON.stringify({ v: 1, dailyBudgetUsd: "0" }));
    expect(await check(null, NOV_4).run).toMatchObject({ state: { paused: true } });
  });

  it("预算读失败（hosted 不是 JSON）→ 抛错、不拿缺省 $30 顶替、不碰熔断标记", async () => {
    await setCircuit(false);
    const before = await circuitState();
    await env.BOT_CONFIG.put("hosted", "{not json");
    await expect(check(31_000_000, NOV_4).run).rejects.toThrow();
    expect(await circuitState()).toEqual(before);
  });

  it("翻转告警投递失败 → 熔断照常写入；下一次判定重投，投出后不再重复", async () => {
    const down = {
      texts: [] as string[],
      fetcher: (async () => new Response("bad gateway", { status: 502 })) as typeof fetch,
    };
    expect(await check(31_000_000, NOV_4, down).run).toMatchObject({
      state: { paused: true, notifiedPaused: false },
      alerted: false,
    });
    expect(await circuitState()).toMatchObject({ paused: true });

    const retry = check(31_000_000, NOV_4);
    expect(await retry.run).toMatchObject({ changed: false, alerted: true });
    expect(retry.alerts.texts).toEqual([expect.stringContaining("托管熔断")]);

    const quiet = check(31_000_000, NOV_4);
    expect(await quiet.run).toMatchObject({ alerted: false });
    expect(quiet.alerts.texts).toEqual([]);
  });

  it("查询失败 → 抛错、不碰熔断标记（保留上一次判定）", async () => {
    await setCircuit(true);
    const before = await circuitState();
    const sql: AnalyticsSqlPort = {
      query: async () => {
        throw new Error("analytics down");
      },
    };
    await expect(
      runHostedBudgetCheck({
        sql,
        dataset: "sigla_bot_testnet",
        kv: env.BOT_CONFIG,
        webhook: undefined,
        env: "testnet",
        now: () => NOV_4,
      }),
    ).rejects.toThrow("analytics down");
    expect(await circuitState()).toEqual(before);
  });
});
