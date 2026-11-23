// bot 推送（SIGLA-1663）× workerd：条件命中 → 所有者 DO 判冷却 / 每日配额 → 经 Queue 投 `BotPushIntent`（消费者由
// tests/fakeServer.js 顶替、收进内存）；凭证变为失效时投所有者级系统通知、不计配额；`GET /quota` 回今日余量。
// 快进时钟与 HL / provider 替身同 condition.integration.test.ts。
import { APICallError } from "ai";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { type Run } from "@sigla/bot/server";
import type { ModelCredentialService } from "@sigla/model-access/server";
import { fakeApiKey } from "@sigla/model-access/testing";
import type { BotPushIntent } from "@sigla/notifications/contract";

import { disconnectCredentials } from "../tests/testing/credentialKit";
import { kernelOf } from "../tests/testing/ownerKernel";
import type { BotOwner } from "./owner/BotOwner";
import { createOwnerStores } from "./owner/ownerStores";
import { CHECK_TICK_CALLBACK } from "./owner/routineAlarms";

const ORIGIN = "https://bot.testnet.sigla.pro";
const ALICE = { token: "a".repeat(43), userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" };
const LOCAL_KEK = `1:${btoa(String.fromCharCode(...new Uint8Array(32).fill(42)))}`;

function call(path: string, init: { method?: string; body?: unknown } = {}) {
  return exports.default.fetch(
    new Request(ORIGIN + "/v1" + path, {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bearer ${ALICE.token}`,
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    }),
  );
}

function ownerStub() {
  return env.BOT_OWNER.getByName(ALICE.userId) as unknown as DurableObjectStub<BotOwner>;
}

async function connectModel() {
  const response = await call("/credentials", {
    method: "POST",
    body: {
      provider: "deepseek",
      apiKey: fakeApiKey("deepseek", "ok"),
    },
  });
  expect(response.status).toBe(201);
}

async function createBot(): Promise<string> {
  const response = await call("/bots", { method: "POST", body: { name: "Watcher" } });
  return (await response.json<{ bot: { botId: string } }>()).bot.botId;
}

/** 预录夹具里 manual 账户保证金率 = 0.05（cross mm 4.5 ÷ cross 净值 90）：阈值 0.05 = 当下已成立。 */
const HOLDING = {
  type: "condition",
  v: 1,
  intervalMin: 5,
  conditions: [{ kind: "margin_ratio", v: 1, threshold: "0.05" }],
};

function tickJobs() {
  return runInDurableObject(ownerStub(), (_i, state) =>
    state.storage.sql
      .exec<{ id: string; time: number; payload: string }>(
        "SELECT id, time, payload FROM cf_agents_jobs WHERE fn = ?",
        CHECK_TICK_CALLBACK,
      )
      .toArray(),
  );
}

/** 快进时钟：把这一档的节拍 job 拨到「刚到期」、跑一次 alarm；返回回调排好的下一拍。 */
async function fastForwardTick(intervalMin: number): Promise<number> {
  await runInDurableObject(ownerStub(), (_i, state) => {
    const job = state.storage.sql
      .exec<{ id: string; payload: string }>(
        "SELECT id, payload FROM cf_agents_jobs WHERE fn = ?",
        CHECK_TICK_CALLBACK,
      )
      .toArray()
      .find((row) => row.payload.includes(`"intervalMin":${String(intervalMin)}`));
    if (job === undefined) throw new Error("interval has no tick");
    state.storage.sql.exec(
      "UPDATE cf_agents_jobs SET time = ? WHERE id = ?",
      Date.now() - 1000,
      job.id,
    );
  });
  await runDurableObjectAlarm(ownerStub());
  const [next] = await tickJobs();
  return next?.time ?? 0;
}

function runsOfRoutine(routineId: string): Promise<Run[]> {
  return runInDurableObject(ownerStub(), (_i, state) =>
    createOwnerStores(state.storage).runs.listByRoutine(routineId, 50),
  );
}

async function settledRun(routineId: string): Promise<Run> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const [run] = await runsOfRoutine(routineId);
    if (run && run.status !== "running") return run;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("routine run did not settle");
}

function pushedIntents(): Promise<BotPushIntent[]> {
  const server = env.SERVER as unknown as { pushedIntents(): Promise<BotPushIntent[]> };
  return server.pushedIntents();
}

/** 等 Queue 把意图送到替身消费者（本地 Queue 异步投递）。 */
async function intentsWhere(match: (intent: BotPushIntent) => boolean, count: number) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const found = (await pushedIntents()).filter(match);
    if (found.length >= count) return found;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("push intents did not arrive");
}

beforeAll(async () => {
  const binding = env.CREDENTIAL_KEK as unknown as Record<
    string,
    () => Promise<{ create(value: string): Promise<string> }>
  >;
  const admin = await binding["SecretsStoreSecret::admin_api"]!();
  await admin.create(LOCAL_KEK).catch(() => undefined);
});

beforeEach(async () => {
  await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: false }));
  await env.BOT_CONFIG.delete("quota");
});

afterEach(async () => {
  const { bots } = await (await call("/bots")).json<{ bots: { botId: string }[] }>();
  for (const bot of bots) await call(`/bots/${bot.botId}`, { method: "DELETE" });
  await disconnectCredentials(call);
});

describe("命中推送", () => {
  it("命中即投 BotPushIntent（只有事件类型 + 币种 + 不透明 ID，定位到命中卡），冷却期内的再次命中只落线程", async () => {
    await connectModel();
    const botId = await createBot();
    const created = await call(`/bots/${botId}/routines`, {
      method: "POST",
      body: { name: "Margin", task: "explain", trigger: HOLDING, modelSlot: "check" },
    });
    const { routine } = await created.json<{ routine: { routineId: string } }>();

    await fastForwardTick(5); // 基线
    await fastForwardTick(5); // 命中
    const run = await settledRun(routine.routineId);
    const [intent] = await intentsWhere((item) => item.intentId === `${run.runId}:0`, 1);
    expect(intent).toEqual({
      v: 1,
      kind: "bot",
      intentId: `${run.runId}:0`,
      userId: ALICE.userId,
      thread: { botId, botName: "Watcher", messageId: run.firstMessageId },
      template: { key: "routine_hit", event: "margin_ratio", coin: null },
      expiresAt: expect.any(String) as unknown as string,
    });
    // 白名单：观测值 / 阈值 / task / 模型文本 / 地址都不进意图。
    expect(JSON.stringify(intent)).not.toMatch(/0\.05|explain|0x/);

    const quota = await (
      await call("/quota")
    ).json<{ push: { used: number; remaining: number } }>();
    expect(quota.push).toMatchObject({ perDay: 30, used: 1, remaining: 29 });

    // 退回阈值另一侧再成立需要回差；这里直接把条件重新待命，模拟 1 h 内的又一次命中。
    await runInDurableObject(ownerStub(), (_i, state) => {
      state.storage.sql.exec("UPDATE routine_condition_states SET armed = 1, baseline_pending = 0");
    });
    await fastForwardTick(5);
    const runs = await runsOfRoutine(routine.routineId);
    expect(runs).toHaveLength(2);
    // 冷却：第二次命中的 Run 照样落线程，但不投递。
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(
      (await pushedIntents()).filter((item) => item.intentId.startsWith(runs[0]!.runId)),
    ).toEqual([]);
    const after = await (await call("/quota")).json<{ push: { used: number } }>();
    expect(after.push.used).toBe(1);
  });

  it("静音的 bot 命中照常落线程、不投推送、不扣配额；取消静音后恢复推送", async () => {
    await connectModel();
    const before = await (await call("/quota")).json<{ push: { used: number } }>();
    const botId = await createBot();
    const muted = await call(`/bots/${botId}`, {
      method: "PATCH",
      body: { notificationsMuted: true },
    });
    expect(muted.status).toBe(200);
    expect(
      (await muted.json<{ bot: { notificationsMuted: boolean } }>()).bot.notificationsMuted,
    ).toBe(true);
    const created = await call(`/bots/${botId}/routines`, {
      method: "POST",
      body: { name: "Margin", task: "explain", trigger: HOLDING, modelSlot: "check" },
    });
    const { routine } = await created.json<{ routine: { routineId: string } }>();

    await fastForwardTick(5); // 基线
    await fastForwardTick(5); // 命中
    const run = await settledRun(routine.routineId);
    expect(run.firstMessageId).not.toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect((await pushedIntents()).filter((item) => item.intentId.startsWith(run.runId))).toEqual(
      [],
    );
    const quota = await (await call("/quota")).json<{ push: { used: number } }>();
    expect(quota.push.used).toBe(before.push.used);

    const unmuted = await call(`/bots/${botId}`, {
      method: "PATCH",
      body: { notificationsMuted: false },
    });
    expect(
      (await unmuted.json<{ bot: { notificationsMuted: boolean } }>()).bot.notificationsMuted,
    ).toBe(false);
    // 静音期间的命中不进冷却：重新待命后的下一次命中直接投。
    await runInDurableObject(ownerStub(), (_i, state) => {
      state.storage.sql.exec("UPDATE routine_condition_states SET armed = 1, baseline_pending = 0");
    });
    await fastForwardTick(5);
    const [latest] = await runsOfRoutine(routine.routineId);
    expect(latest!.runId).not.toBe(run.runId);
    await intentsWhere((item) => item.intentId === `${latest!.runId}:0`, 1);
    const after = await (await call("/quota")).json<{ push: { used: number } }>();
    expect(after.push.used).toBe(before.push.used + 1);
  });
});

describe("系统通知", () => {
  it("凭证变为 invalid_key 投一条无线程目标的通知（不计配额），重复失败不再投", async () => {
    await connectModel();
    const before = await (await call("/quota")).json<{ push: { used: number } }>();
    const invalid = new APICallError({
      message: "x",
      url: "https://api.deepseek.com/chat/completions",
      requestBodyValues: {},
      statusCode: 401,
      responseBody: JSON.stringify({ error: { message: "Authentication Fails" } }),
    });
    const changedAt = await runInDurableObject(ownerStub(), (instance) => {
      const credentials = (kernelOf(instance) as unknown as { credentials: ModelCredentialService })
        .credentials;
      const repository = createOwnerStores(
        (kernelOf(instance) as unknown as { ctx: DurableObjectState }).ctx.storage,
      ).modelCredential;
      const credential = repository.forSlot("chat")!;
      credentials.recordModelError(credential, invalid);
      credentials.recordModelError(credential, invalid);
      return repository.get(credential.id)?.statusChangedAt;
    });
    const notices = await intentsWhere(
      (item) =>
        item.userId === ALICE.userId &&
        item.template.key === "credential_invalid" &&
        item.intentId.endsWith(String(Date.parse(changedAt!))),
      1,
    );
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ thread: null, template: { key: "credential_invalid" } });
    const quota = await (await call("/quota")).json<{ push: { used: number } }>();
    expect(quota.push.used).toBe(before.push.used);
  });
});
