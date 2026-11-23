// 一把 key 失效只影响用到它的槽（ADR-0241 §2，SIGLA-1994）：/me 读模型、定时 / 条件 Routine 派活、聊天提交闸、修好自动恢复、不静默回落。
import { APICallError } from "ai";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { CredentialStatus, KeyFailure } from "@sigla/agent-tooling";
import { type Run } from "@sigla/bot/server";
import type { ModelCredentialService } from "@sigla/model-access/server";
import { fakeApiKey } from "@sigla/model-access/testing";
import type { BotPushIntent } from "@sigla/notifications/contract";

import { disconnectCredentials, enableProviderForTest } from "../tests/testing/credentialKit";
import { kernelOf } from "../tests/testing/ownerKernel";
import type { BotOwner } from "./owner/BotOwner";
import { createOwnerStores } from "./owner/ownerStores";
import { CHECK_TICK_CALLBACK, ROUTINE_FIRE_CALLBACK } from "./owner/routineAlarms";

const ORIGIN = "https://bot.testnet.sigla.pro";
const ALICE = { token: "a".repeat(43), userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" };
const LOCAL_KEK = `1:${btoa(String.fromCharCode(...new Uint8Array(32).fill(42)))}`;
const SCHEDULE = { type: "schedule", v: 1, cadence: "daily", time: "08:00", tz: "Europe/Berlin" };
const HOLDING = {
  type: "condition",
  v: 1,
  intervalMin: 5,
  conditions: [{ kind: "margin_ratio", v: 1, threshold: "0.05" }],
};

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

async function connect(provider: "deepseek" | "openai"): Promise<string> {
  const response = await call("/credentials", {
    method: "POST",
    body: { provider, apiKey: fakeApiKey(provider, "ok") },
  });
  expect(response.status).toBe(201);
  return (await response.json<{ credential: { id: string } }>()).credential.id;
}

/** 对话槽 = OpenAI，巡检槽 = DeepSeek。 */
async function splitSlots() {
  const check = await connect("deepseek");
  const chat = await connect("openai");
  const response = await call("/model-slots", {
    method: "PUT",
    body: {
      chat: { credentialId: chat, modelId: "gpt-6-luna" },
      check: { credentialId: check, modelId: "deepseek-flash" },
    },
  });
  expect(response.status).toBe(200);
  return { chat, check };
}

async function createBot() {
  const response = await call("/bots", { method: "POST", body: { name: "Watcher" } });
  expect(response.status).toBe(201);
  return (await response.json<{ bot: { botId: string } }>()).bot.botId;
}

async function createRoutine(botId: string, modelSlot: "chat" | "check", trigger: unknown) {
  const response = await call(`/bots/${botId}/routines`, {
    method: "POST",
    body: { name: `On ${modelSlot}`, task: "brief", trigger, modelSlot },
  });
  expect(response.status).toBe(201);
  return (await response.json<{ routine: { routineId: string } }>()).routine.routineId;
}

function setStatus(id: string, status: CredentialStatus) {
  return runInDurableObject(ownerStub(), (_i, state) =>
    createOwnerStores(state.storage).modelCredential.setStatus(id, status),
  );
}

async function keyFailures() {
  const body = await (await call("/me")).json<{ owner: { keyFailures: KeyFailure[] | null } }>();
  return body.owner.keyFailures;
}

function runsOf(routineId: string): Promise<Run[]> {
  return runInDurableObject(ownerStub(), (_i, state) =>
    createOwnerStores(state.storage).runs.listByRoutine(routineId, 50),
  );
}

async function settledRun(routineId: string): Promise<Run> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const [run] = await runsOf(routineId);
    if (run && run.status !== "running") return run;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("routine run did not settle");
}

/** 把这条定时 Routine 的 job 拨到刚到期，跑一次 alarm。 */
async function fire(routineId: string) {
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

async function tick() {
  await runInDurableObject(ownerStub(), (_i, state) => {
    const job = state.storage.sql
      .exec<{ id: string }>("SELECT id FROM cf_agents_jobs WHERE fn = ?", CHECK_TICK_CALLBACK)
      .toArray()[0];
    if (job === undefined) throw new Error("no tick");
    state.storage.sql.exec(
      "UPDATE cf_agents_jobs SET time = ? WHERE id = ?",
      Date.now() - 1000,
      job.id,
    );
  });
  await runDurableObjectAlarm(ownerStub());
}

let restore: () => void = () => undefined;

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
  restore = enableProviderForTest("openai");
});

afterEach(async () => {
  const { bots } = await (await call("/bots")).json<{ bots: { botId: string }[] }>();
  for (const bot of bots) await call(`/bots/${bot.botId}`, { method: "DELETE" });
  // 被槽引用的 key 删不掉：先把两个槽都收到最先连的那把（它最后删，带着槽一起清）
  const slots = await (await call("/model-slots")).json<{ slots: unknown }>();
  if (slots.slots !== null) {
    await runInDurableObject(ownerStub(), (_i, state) => {
      const db = createOwnerStores(state.storage);
      const [first] = db.modelCredential.list();
      if (first === undefined) return;
      const choice = { credentialId: first.id, modelId: "deepseek-flash" };
      db.modelSlots.set({ chat: choice, check: choice });
    });
  }
  await disconnectCredentials(call);
  restore();
});

describe("/me 的失效读模型", () => {
  it("点名服务商、范围与被暂停的 Routine；托管 = null，都正常 = 空", async () => {
    expect(await keyFailures()).toBeNull();
    const { check } = await splitSlots();
    const botId = await createBot();
    await createRoutine(botId, "check", SCHEDULE);
    await createRoutine(botId, "chat", SCHEDULE);
    expect(await keyFailures()).toEqual([]);

    await setStatus(check, "invalid_key");
    expect(await keyFailures()).toEqual([
      {
        credentialId: check,
        provider: "deepseek",
        endpointName: null,
        region: null,
        reason: "invalid_key",
        since: expect.any(String) as unknown as string,
        chat: false,
        check: true,
        pausedRoutines: 1,
        pausedBotIds: [botId],
      },
    ]);
  });

  it("换了模型槽就不再引用失效的 key：范围立刻收回", async () => {
    const { chat, check } = await splitSlots();
    await setStatus(check, "invalid_key");
    const switched = await call("/model-slots", {
      method: "PUT",
      body: {
        chat: { credentialId: chat, modelId: "gpt-6-luna" },
        check: { credentialId: chat, modelId: "gpt-6-luna" },
      },
    });
    expect(switched.status).toBe(200);
    expect(await keyFailures()).toEqual([]);
  });

  it("切回托管：失效的 key 不再暂停任何东西（只有显式切换才走托管）", async () => {
    const { check } = await splitSlots();
    await setStatus(check, "invalid_key");
    await call("/model-access", { method: "PUT", body: { mode: "hosted" } });
    expect(await keyFailures()).toBeNull();
  });
});

describe("定时 Routine 按槽判定", () => {
  it("巡检槽失效：走它的 Routine 不跑，走对话槽的照跑", async () => {
    const { check } = await splitSlots();
    const botId = await createBot();
    const onCheck = await createRoutine(botId, "check", SCHEDULE);
    const onChat = await createRoutine(botId, "chat", SCHEDULE);
    await setStatus(check, "invalid_key");

    await fire(onCheck);
    expect(await runsOf(onCheck)).toEqual([]);
    await fire(onChat);
    // 替身的 OpenAI Responses 不支持这条流式路径，只断言派活走了对话槽那把 key
    expect(await settledRun(onChat)).toMatchObject({ modelSlot: "chat", provider: "openai" });
  });

  it("对话槽失效：走巡检槽的 Routine 照跑，且走的是巡检槽那把 key", async () => {
    const { chat } = await splitSlots();
    const botId = await createBot();
    const onCheck = await createRoutine(botId, "check", SCHEDULE);
    const onChat = await createRoutine(botId, "chat", SCHEDULE);
    await setStatus(chat, "out_of_credit");

    await fire(onChat);
    expect(await runsOf(onChat)).toEqual([]);
    await fire(onCheck);
    expect(await settledRun(onCheck)).toMatchObject({ status: "succeeded", provider: "deepseek" });
  });

  it("两个槽同时失效：都不跑，也不静默回落到托管或别的 key", async () => {
    const { chat, check } = await splitSlots();
    const botId = await createBot();
    const onCheck = await createRoutine(botId, "check", SCHEDULE);
    const onChat = await createRoutine(botId, "chat", SCHEDULE);
    await setStatus(chat, "invalid_key");
    await setStatus(check, "invalid_key");

    await fire(onCheck);
    await fire(onChat);
    expect(await runsOf(onCheck)).toEqual([]);
    expect(await runsOf(onChat)).toEqual([]);
    const access = await (await call("/model-access")).json<{ mode: string }>();
    expect(access.mode).toBe("byok");
  });

  it("修好自动恢复：重新检查通过后，同一条 Routine 不用改就能再跑；失效卡范围清空", async () => {
    const { check } = await splitSlots();
    const botId = await createBot();
    const onCheck = await createRoutine(botId, "check", SCHEDULE);
    await setStatus(check, "out_of_credit");
    await fire(onCheck);
    expect(await runsOf(onCheck)).toEqual([]);

    const verified = await call(`/credentials/${check}/verify`, { method: "POST" });
    expect(verified.status).toBe(200);
    expect(await keyFailures()).toEqual([]);
    await fire(onCheck);
    expect(await settledRun(onCheck)).toMatchObject({ status: "succeeded", provider: "deepseek" });
  });

  it("修好自动恢复：换一把 key 后同样恢复", async () => {
    const { check } = await splitSlots();
    const botId = await createBot();
    const onCheck = await createRoutine(botId, "check", SCHEDULE);
    await setStatus(check, "invalid_key");

    const rotated = await call(`/credentials/${check}`, {
      method: "PUT",
      body: { apiKey: fakeApiKey("deepseek", "ok", "n3wk") },
    });
    expect(rotated.status).toBe(200);
    expect(await keyFailures()).toEqual([]);
    await fire(onCheck);
    expect(await settledRun(onCheck)).toMatchObject({ status: "succeeded", provider: "deepseek" });
  });
});

describe("失效通知点名服务商和范围", () => {
  function pushedIntents(): Promise<BotPushIntent[]> {
    const server = env.SERVER as unknown as { pushedIntents(): Promise<BotPushIntent[]> };
    return server.pushedIntents();
  }

  function fail(credentialId: string) {
    return runInDurableObject(ownerStub(), (instance, state) => {
      const repository = createOwnerStores(state.storage).modelCredential;
      const credentials = (kernelOf(instance) as unknown as { credentials: ModelCredentialService })
        .credentials;
      const invalid = new APICallError({
        message: "invalid",
        url: "https://api.deepseek.com",
        requestBodyValues: {},
        statusCode: 401,
      });
      credentials.recordModelError(repository.get(credentialId)!, invalid);
      return repository.get(credentialId)?.statusChangedAt;
    });
  }

  async function noticeAt(changedAt: string | undefined) {
    const suffix = String(Date.parse(changedAt!));
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const found = (await pushedIntents()).find((item) => item.intentId.endsWith(suffix));
      if (found !== undefined) return found;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return undefined;
  }

  it("巡检槽的 key 失效：通知带服务商名和 check 范围", async () => {
    const { check } = await splitSlots();
    const notice = await noticeAt(await fail(check));
    expect(notice?.template).toEqual({
      key: "credential_invalid",
      provider: "DeepSeek",
      scope: "check",
    });
  });

  it("两个槽共用的 key 失效：both", async () => {
    const id = await connect("deepseek");
    const notice = await noticeAt(await fail(id));
    expect(notice?.template).toMatchObject({ provider: "DeepSeek", scope: "both" });
  });
});

describe("条件 Routine 按槽判定", () => {
  it("巡检槽失效：节拍照走，走巡检槽的这拍不读不跑；修好后下一拍恢复", async () => {
    const { check } = await splitSlots();
    const botId = await createBot();
    const onCheck = await createRoutine(botId, "check", HOLDING);
    await setStatus(check, "invalid_key");
    await tick();
    await tick();
    expect(await runsOf(onCheck)).toEqual([]);
    expect(
      await runInDurableObject(
        ownerStub(),
        (_i, state) => createOwnerStores(state.storage).routines.get(onCheck)?.lastCheckedAt,
      ),
    ).toBeNull();

    await setStatus(check, "ok");
    await tick();
    expect(
      await runInDurableObject(
        ownerStub(),
        (_i, state) => createOwnerStores(state.storage).routines.get(onCheck)?.lastCheckedAt,
      ),
    ).not.toBeNull();
  });
});
