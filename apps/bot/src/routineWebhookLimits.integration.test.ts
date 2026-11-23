// Routine 入站 webhook 的成本与滥用（SIGLA-2444，ADR-0305 §7）：突发层（Worker `ratelimits`，每地址 10 / 每所有者 30 每分钟，不进 DO）、
// 日量层（DO 内每 Routine 每 UTC 日 200 封）、每 Routine 串行 FIFO（同一时刻至多一个 Run、深 5、排队超 5 min 记 stale 不起 Run）。
// 独立账户：突发层按所有者计数，不与 routineWebhook.integration.test.ts 的账户互相挤。出站 provider 请求落到替身。
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { type AgentRuntime, type Run } from "@sigla/bot/server";
import { fakeApiKey, releaseFakeGate } from "@sigla/model-access/testing";
import type { BotPushIntent } from "@sigla/notifications/contract";
import { type RoutineView, type RoutineWebhookAddress } from "@sigla/routines/server";

import { callAs, installKek, ownerStubOf, type TestAccount } from "../tests/testing/ownerAccount";
import { kernelOf } from "../tests/testing/ownerKernel";
import type { Env } from "./bindings";
import { createOwnerStores } from "./owner/ownerStores";
import { handleWebhookRequest } from "./routes/webhook";

const ACCOUNT: TestAccount = {
  token: "Wl".repeat(21) + "W",
  userId: "4c4c4c4c-4c4c-4c4c-8c4c-4c4c4c4c4c4c",
};
const WEBHOOK = { type: "webhook", v: 1 } as const;
const MINUTE_MS = 60_000;

function ownerStub() {
  return ownerStubOf(ACCOUNT);
}

function deliver(url: string, body = "{}"): Promise<Response> {
  return exports.default.fetch(new Request(url, { method: "POST", body }));
}

async function createBot(): Promise<string> {
  const created = await callAs(ACCOUNT, "/bots", { method: "POST", body: { name: "Signals" } });
  expect(created.status).toBe(201);
  return (await created.json<{ bot: { botId: string } }>()).bot.botId;
}

async function webhookRoutine(
  options: { readonly task?: string; readonly enabled?: boolean } = {},
): Promise<{ botId: string; routineId: string; url: string }> {
  const botId = await createBot();
  const created = await callAs(ACCOUNT, `/bots/${botId}/routines`, {
    method: "POST",
    body: { name: "TV alert", task: options.task ?? "act on the alert", trigger: WEBHOOK },
  });
  expect(created.status).toBe(201);
  const { routineId } = (await created.json<{ routine: RoutineView }>()).routine;
  const generated = await callAs(ACCOUNT, `/bots/${botId}/routines/${routineId}/webhook`, {
    method: "POST",
  });
  expect(generated.status).toBe(201);
  const { url } = await generated.json<RoutineWebhookAddress>();
  if (options.enabled === false) {
    await callAs(ACCOUNT, `/bots/${botId}/routines/${routineId}`, {
      method: "PATCH",
      body: { enabled: false },
    });
  }
  return { botId, routineId, url };
}

function deliveries(routineId?: string) {
  return runInDurableObject(ownerStub(), (_i, state) =>
    state.storage.sql
      .exec<{ delivery_id: string; outcome: string; run_id: string | null }>(
        `SELECT delivery_id, outcome, run_id FROM routine_webhook_deliveries
         ${routineId === undefined ? "" : "WHERE routine_id = ?"} ORDER BY received_at, rowid`,
        ...(routineId === undefined ? [] : [routineId]),
      )
      .toArray(),
  );
}

/** server 替身收到的推送意图（SIGLA-2446）。 */
function pushedIntents(): Promise<BotPushIntent[]> {
  return (env.SERVER as unknown as { pushedIntents(): Promise<BotPushIntent[]> }).pushedIntents();
}

/** Routine 视图上今天已出过的线程系统提示（SIGLA-2446）。 */
async function todayNotices(botId: string, routineId: string): Promise<readonly string[]> {
  const response = await callAs(ACCOUNT, `/bots/${botId}/routines/${routineId}`);
  const { routine } = await response.json<{ routine: RoutineView }>();
  return routine.webhook?.todayNotices ?? [];
}

function runsOfRoutine(routineId: string): Promise<Run[]> {
  return runInDurableObject(ownerStub(), (_i, state) =>
    createOwnerStores(state.storage).runs.listByRoutine(routineId, 50),
  );
}

async function until<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
  for (let attempt = 0; attempt < 300; attempt += 1) {
    const value = await read();
    if (done(value)) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("condition not reached");
}

/** Workers Rate Limiting 的计数替身：按部署值（wrangler.jsonc，wranglerConfig.test 守）固定窗口计数，记下每次的键。 */
function countingLimiter(limit: number) {
  const counts = new Map<string, number>();
  const keys: string[] = [];
  return {
    keys,
    limit: ({ key }: { key: string }) => {
      keys.push(key);
      const next = (counts.get(key) ?? 0) + 1;
      counts.set(key, next);
      return Promise.resolve({ success: next <= limit });
    },
  };
}

beforeAll(async () => {
  await installKek();
});

beforeEach(async () => {
  await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: false }));
  const credential = await callAs(ACCOUNT, "/credentials", {
    method: "POST",
    body: { provider: "deepseek", apiKey: fakeApiKey("deepseek", "ok") },
  });
  expect([201, 409]).toContain(credential.status);
});

afterEach(async () => {
  await env.BOT_CONFIG.delete("webhook");
  const { bots } = await (await callAs(ACCOUNT, "/bots")).json<{ bots: { botId: string }[] }>();
  for (const bot of bots) {
    await runInDurableObject(ownerStub(), (instance) =>
      (kernelOf(instance) as unknown as { runtime: AgentRuntime }).runtime.abort(bot.botId),
    );
    await callAs(ACCOUNT, `/bots/${bot.botId}`, { method: "DELETE" });
  }
});

describe("突发层：Worker ratelimits（ADR-0305 §7）", () => {
  function limitedEnv() {
    const address = countingLimiter(10);
    const owner = countingLimiter(30);
    const points: { indexes: string[]; blobs: string[]; doubles: number[] }[] = [];
    const limited = {
      ...env,
      WEBHOOK_ADDRESS_LIMITER: address,
      WEBHOOK_OWNER_LIMITER: owner,
      BOT_METRICS: { writeDataPoint: (point: (typeof points)[number]) => points.push(point) },
    } as unknown as Env;
    return { limited, address, owner, points };
  }

  it("每地址第 11 次回 429 + Retry-After: 60，不进 DO、不记来件，只打 AE webhook_rate_limited", async () => {
    // Routine 关着：放行的 10 次进 DO 后回 409 并记 inactive，正好数出「进了 DO 的」
    const { routineId, url } = await webhookRoutine({ enabled: false });
    const { limited, address, points } = limitedEnv();
    const statuses: number[] = [];
    let last: Response | undefined;
    for (let i = 0; i < 11; i += 1) {
      last = await handleWebhookRequest(new Request(url, { method: "POST", body: "{}" }), limited);
      statuses.push(last.status);
    }
    expect(statuses).toEqual([...Array<number>(10).fill(409), 429]);
    expect(last!.headers.get("retry-after")).toBe("60");
    expect(await last!.json()).toEqual({ error: "RATE_LIMITED" });
    expect(await deliveries(routineId)).toHaveLength(10);
    // 地址键是令牌哈希，不是路径里的原文
    const raw = url.split(".").at(-2)!;
    expect(new Set(address.keys).size).toBe(1);
    expect(address.keys[0]).toMatch(/^[0-9a-f]{64}$/);
    expect(address.keys[0]).not.toContain(raw);
    expect(points).toEqual([
      { indexes: [ACCOUNT.userId], blobs: ["webhook_rate_limited", "address"], doubles: [1] },
    ]);
  });

  it("每所有者第 31 次回 429（跨地址合计），不进 DO", async () => {
    const routines = [];
    for (let i = 0; i < 4; i += 1) routines.push(await webhookRoutine({ enabled: false }));
    const { limited, owner, points } = limitedEnv();
    const statuses: number[] = [];
    // 4 个地址轮流发，每个地址都不到 10 次：第 31 次撞所有者层
    for (let i = 0; i < 31; i += 1) {
      const response = await handleWebhookRequest(
        new Request(routines[i % 4]!.url, { method: "POST", body: "{}" }),
        limited,
      );
      statuses.push(response.status);
      if (i === 30) {
        expect(response.headers.get("retry-after")).toBe("60");
        expect(await response.json()).toEqual({ error: "RATE_LIMITED" });
      }
    }
    expect(statuses).toEqual([...Array<number>(30).fill(409), 429]);
    expect(new Set(owner.keys)).toEqual(new Set([ACCOUNT.userId]));
    expect(await deliveries()).toHaveLength(30);
    expect(points.map((point) => point.blobs)).toEqual([["webhook_rate_limited", "owner"]]);
  });
});

describe("日量层：每 Routine 每 UTC 日 200 封（ADR-0305 §7）", () => {
  it("第 200 封照收，第 201 封回 429 DAILY_LIMIT、Retry-After 到 UTC 0 点、记 daily_limit；KV 可调", async () => {
    const { botId, routineId, url } = await webhookRoutine();
    const today = new Date().toISOString().slice(0, 10);
    // 预置当日已接受 199 封（真打 199 次会撞突发层，也不必）
    await runInDurableObject(ownerStub(), (_i, state) => {
      state.storage.sql.exec(
        "INSERT INTO routine_webhook_daily_accepts (routine_id, utc_day, accepted) VALUES (?, ?, 199)",
        routineId,
        today,
      );
    });
    const twoHundredth = await deliver(url, '{"id":"n200"}');
    expect(twoHundredth.status).toBe(202);

    const rejected = await deliver(url, '{"id":"n201"}');
    expect(rejected.status).toBe(429);
    expect(await rejected.json()).toEqual({ error: "DAILY_LIMIT" });
    const now = new Date();
    const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
    const retryAfter = Number(rejected.headers.get("retry-after"));
    expect(Math.abs(retryAfter - Math.ceil((midnight - now.getTime()) / 1000))).toBeLessThan(5);
    expect((await deliveries(routineId)).map((row) => row.outcome)).toEqual([
      "accepted",
      "daily_limit",
    ]);
    // 推送经所有者 DO 的 outbox 异步投出（SIG-131）：按条件等。
    await vi.waitFor(async () => {
      const firstLimit = (await pushedIntents()).filter(
        (intent) =>
          intent.template.key === "webhook_daily_limit" && intent.intentId.includes(routineId),
      );
      expect(firstLimit).toHaveLength(1);
    });
    const counted = await runInDurableObject(ownerStub(), (_i, state) =>
      createOwnerStores(state.storage).webhooks.acceptedOn(routineId, today),
    );
    expect(counted).toBe(200);

    // 当日首次顶满（SIGLA-2446）：线程系统提示 + 一条所有者级通知；再被拒不再投
    expect((await deliver(url, '{"id":"n202"}')).status).toBe(429);
    expect(await todayNotices(botId, routineId)).toEqual(["daily_limit"]);
    const limitNotices = (await pushedIntents()).filter(
      (intent) =>
        intent.userId === ACCOUNT.userId &&
        intent.template.key === "webhook_daily_limit" &&
        intent.intentId.includes(routineId),
    );
    expect(limitNotices).toHaveLength(1);
    expect(limitNotices[0]!.thread).toBeNull();

    // KV `webhook.dailyAcceptedPerRoutine` 调高即放行（改值不发版）
    await env.BOT_CONFIG.put(
      "webhook",
      JSON.stringify({ v: 1, dailyAcceptedPerRoutine: 201, queueDepth: 5 }),
    );
    expect((await deliver(url, '{"id":"n201b"}')).status).toBe(202);
  });
});

describe("每 Routine 串行 FIFO（ADR-0305 §7）", () => {
  it("四封连发：202 runId 入队时即定，按到达顺序逐个跑、前一个收尾才起下一个", async () => {
    // 第一个 Run 的模型调用停在替身闸门上，直到四封都到：「后三封到达时前一个还在跑」是确定的，不靠来件比 Run 快（SIGLA-2321）
    const gate = `fifo-${crypto.randomUUID()}`;
    const { routineId, url } = await webhookRoutine({ task: `act on the alert [gate:${gate}]` });
    const runIds: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      const response = await deliver(url, JSON.stringify({ id: `seq-${i}`, action: "buy" }));
      expect(response.status).toBe(202);
      runIds.push((await response.json<{ runId: string }>()).runId);
    }
    const queued = (await deliveries(routineId)).map((row) => [row.outcome, row.run_id]);
    await releaseFakeGate(gate);
    expect(queued).toEqual([
      ["accepted", runIds[0]],
      ["queued", runIds[1]],
      ["queued", runIds[2]],
      ["queued", runIds[3]],
    ]);

    await runDurableObjectAlarm(ownerStub());
    const runs = await until(
      () => runsOfRoutine(routineId),
      (all) => all.length === 4 && all.every((run) => run.status !== "running"),
    );
    const ordered = [...runs].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    expect(ordered.map((run) => run.runId)).toEqual(runIds);
    expect(ordered.every((run) => run.status === "succeeded")).toBe(true);
    // 同一时刻至多一个 Run：后一个起跑不早于前一个收尾
    for (let i = 1; i < ordered.length; i += 1) {
      expect(ordered[i]!.startedAt >= ordered[i - 1]!.finishedAt!).toBe(true);
    }
    // 结局推送（SIGLA-2446）：四个 Run 都没写 = done，受 Routine 冷却——只有第一个送出，点开定位到它的来件卡
    const outcomes = await until(
      async () =>
        (await pushedIntents()).filter(
          (intent) =>
            intent.template.key === "routine_webhook" &&
            runIds.some((runId) => intent.intentId.startsWith(`${runId}:`)),
        ),
      (found) => found.length >= 1,
    );
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]!.template).toEqual({ key: "routine_webhook", outcome: "done" });
    expect(outcomes[0]!.thread?.messageId).toBe(ordered[0]!.firstMessageId);
  });

  it("一个 Run 在跑：再 5 封入队、第 7 封回 429 ROUTINE_BUSY；前一个卡 6 min，排队超 5 min 的记 stale 不起 Run，没超的照跑", async () => {
    // [hang]：替身吐半句后挂住，Run 一直 running，直到被取消
    const { botId, routineId, url } = await webhookRoutine({ task: "[hang] act on the alert" });
    const first = await deliver(url, '{"id":"q-0"}');
    expect(first.status).toBe(202);
    await runDurableObjectAlarm(ownerStub());
    const [running] = await until(
      () => runsOfRoutine(routineId),
      (all) => all.length === 1 && all[0]!.status === "running",
    );

    const queuedRunIds: string[] = [];
    for (let i = 1; i <= 5; i += 1) {
      const response = await deliver(url, JSON.stringify({ id: `q-${i}` }));
      expect(response.status).toBe(202);
      queuedRunIds.push((await response.json<{ runId: string }>()).runId);
    }
    const seventh = await deliver(url, '{"id":"q-6"}');
    expect(seventh.status).toBe(429);
    expect(seventh.headers.get("retry-after")).toBe("60");
    expect(await seventh.json()).toEqual({ error: "ROUTINE_BUSY" });
    expect((await deliveries(routineId)).map((row) => row.outcome)).toEqual([
      "accepted",
      "queued",
      "queued",
      "queued",
      "queued",
      "queued",
      "busy",
    ]);

    // 前一个 Run 卡了 6 min：前 4 封排队已 6 min，第 5 封刚到
    await runInDurableObject(ownerStub(), (_i, state) => {
      const sixMinutesAgo = new Date(Date.now() - 6 * MINUTE_MS).toISOString();
      for (const runId of queuedRunIds.slice(0, 4)) {
        state.storage.sql.exec(
          "UPDATE routine_webhook_deliveries SET received_at = ? WHERE run_id = ?",
          sixMinutesAgo,
          runId,
        );
      }
    });
    // 卡住的那个收尾（取消）→ 派队头：过期的逐个结案为 stale，第 5 封起 Run
    await runInDurableObject(ownerStub(), (instance) =>
      (kernelOf(instance) as unknown as { runtime: AgentRuntime }).runtime.abort(
        botId,
        running!.runId,
      ),
    );
    await runDurableObjectAlarm(ownerStub());
    const runs = await until(
      () => runsOfRoutine(routineId),
      (all) => all.length === 2,
    );
    expect(runs.map((run) => run.runId).sort()).toEqual([running!.runId, queuedRunIds[4]].sort());
    const rows = await deliveries(routineId);
    // 按收到时刻排：回拨了 6 min 的 4 封在前
    expect(rows.map((row) => row.outcome)).toEqual([
      "stale",
      "stale",
      "stale",
      "stale",
      "accepted",
      "queued",
      "busy",
    ]);
    // 结案的来件没有 Run，runId 随之清空
    expect(rows.filter((row) => row.outcome === "stale").every((row) => row.run_id === null)).toBe(
      true,
    );
    // 不推送，只在线程出当日首次系统提示（SIGLA-2446）：4 封 stale 只占一次标记
    expect(await todayNotices(botId, routineId)).toEqual(["busy", "stale"]);
    const marks = await runInDurableObject(ownerStub(), (_i, state) =>
      state.storage.sql
        .exec<{ kind: string }>(
          "SELECT kind FROM routine_webhook_day_notices WHERE routine_id = ? ORDER BY kind",
          routineId,
        )
        .toArray()
        .map((row) => row.kind),
    );
    expect(marks).toEqual(["busy", "stale"]);
    expect(
      (await pushedIntents()).some(
        (intent) =>
          intent.thread?.botId === botId &&
          intent.template.key !== "routine_webhook" &&
          intent.template.key !== "routine_approval",
      ),
    ).toBe(false);
  });

  it("原件排队超 5 min 记 stale 后重发：200 duplicate + 原件 outcome、不带 runId；起过 Run 的重发照旧回原 runId", async () => {
    const { botId, routineId, url } = await webhookRoutine({ task: "[hang] act on the alert" });
    const first = await deliver(url, '{"id":"s-0"}');
    expect(first.status).toBe(202);
    const { runId: firstRunId } = await first.json<{ runId: string }>();
    await runDurableObjectAlarm(ownerStub());
    const [running] = await until(
      () => runsOfRoutine(routineId),
      (all) => all.length === 1 && all[0]!.status === "running",
    );
    const queued = await deliver(url, '{"id":"s-1"}');
    expect(queued.status).toBe(202);
    const { runId: queuedRunId } = await queued.json<{ runId: string }>();
    await runInDurableObject(ownerStub(), (_i, state) => {
      state.storage.sql.exec(
        "UPDATE routine_webhook_deliveries SET received_at = ? WHERE run_id = ?",
        new Date(Date.now() - 6 * MINUTE_MS).toISOString(),
        queuedRunId,
      );
    });
    await runInDurableObject(ownerStub(), (instance) =>
      (kernelOf(instance) as unknown as { runtime: AgentRuntime }).runtime.abort(
        botId,
        running!.runId,
      ),
    );
    await runDurableObjectAlarm(ownerStub());
    await until(
      () => deliveries(routineId),
      (all) => all.some((row) => row.outcome === "stale"),
    );

    const resentStale = await deliver(url, '{"id":"s-1"}');
    expect(resentStale.status).toBe(200);
    const staleBody = await resentStale.json<Record<string, unknown>>();
    expect(staleBody).toEqual({
      deliveryId: expect.any(String),
      duplicate: true,
      outcome: "stale",
    });
    const resentRun = await deliver(url, '{"id":"s-0"}');
    expect(resentRun.status).toBe(200);
    expect(await resentRun.json()).toEqual({
      deliveryId: expect.any(String),
      runId: firstRunId,
      duplicate: true,
    });
    const rows = await deliveries(routineId);
    expect(rows.slice(-2).map((row) => [row.outcome, row.run_id])).toEqual([
      ["duplicate", queuedRunId],
      ["duplicate", firstRunId],
    ]);
    expect(await runsOfRoutine(routineId)).toHaveLength(1);
  });

  it("排队期间 Routine 被关：派活时重算生效式，记 inactive、不起 Run", async () => {
    const { botId, routineId, url } = await webhookRoutine({ task: "[hang] act on the alert" });
    expect((await deliver(url, '{"id":"i-0"}')).status).toBe(202);
    await runDurableObjectAlarm(ownerStub());
    const [running] = await until(
      () => runsOfRoutine(routineId),
      (all) => all.length === 1 && all[0]!.status === "running",
    );
    expect((await deliver(url, '{"id":"i-1"}')).status).toBe(202);
    await callAs(ACCOUNT, `/bots/${botId}/routines/${routineId}`, {
      method: "PATCH",
      body: { enabled: false },
    });
    await runInDurableObject(ownerStub(), (instance) =>
      (kernelOf(instance) as unknown as { runtime: AgentRuntime }).runtime.abort(
        botId,
        running!.runId,
      ),
    );
    await runDurableObjectAlarm(ownerStub());
    const rows = await until(
      () => deliveries(routineId),
      (all) => all.at(-1)?.outcome === "inactive",
    );
    expect(rows.map((row) => [row.outcome, row.run_id])).toEqual([
      ["accepted", running!.runId],
      ["inactive", null],
    ]);
    expect(await runsOfRoutine(routineId)).toHaveLength(1);
  });
});
