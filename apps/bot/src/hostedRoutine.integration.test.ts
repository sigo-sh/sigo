// 托管模式下的 Routine（SIGLA-1949，ADR-0239 §1 / §2 / §5）：托管所有者无凭证即可实例化模板、预置 Routine 按时跑；Routine 来源
// Run 走 `routine` 用途路由；Routine 当日花费到上限后到点不再派活、只推一次所有者级系统通知（不计推送配额），用户自己发消息照常；
// 跨 UTC 日自动恢复、不改写 Routine。出站 provider 请求落到 `@sigla/bot/testing` 的替身；所有者用 fakeServer 的「0」账户。
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { type Run } from "@sigla/bot/server";
import { fakeApiKey } from "@sigla/model-access/testing";
import type { BotPushIntent } from "@sigla/notifications/contract";

import { disconnectCredentials } from "../tests/testing/credentialKit";
import { LOCAL_KEK } from "../tests/testing/ownerKit";
import { isThreadFrame, mergedThread } from "../tests/testing/threadFrames";
import type { BotOwner } from "./owner/BotOwner";
import { createOwnerStores } from "./owner/ownerStores";
import { ROUTINE_FIRE_CALLBACK } from "./owner/routineAlarms";

const ORIGIN = "https://bot.testnet.sigla.pro";
const OWNER = { token: "0".repeat(43), userId: "00000000-0000-4000-8000-000000000001" };
const DAY_MS = 86_400_000;

type Frame = Record<string, unknown>;

interface RoutineBody {
  routineId: string;
  enabled: boolean;
  nextFireAt: string | null;
  updatedAt: string;
  task: string;
}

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

function fakeServer() {
  return env.SERVER as unknown as {
    setStarterGrantsAvailable(userId: string, available: boolean): Promise<void>;
    pushedIntents(): Promise<BotPushIntent[]>;
  };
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

/** KV `hosted`：每日额度只在当日桶还没建时生效（每个用例先清桶）；Routine 占比每次现读。 */
async function setHosted(config: {
  dailyAllowanceMicroUsd?: number;
  routineSharePercent?: number;
}) {
  await env.BOT_CONFIG.put("hosted", JSON.stringify({ v: 1, ...config }));
}

async function fromTemplate() {
  const response = await call("/bots/from-template", {
    method: "POST",
    body: { templateKey: "morning_brief", timeZone: "UTC" },
  });
  expect(response.status).toBe(201);
  return response.json<{ bot: { botId: string }; routine: RoutineBody }>();
}

/** 快进时钟：把这条 Routine 的 job 与 `next_fire_at` 拨到「刚到期」，跑一次 alarm（同 routine.integration）。 */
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

async function modelAccess(): Promise<{
  mode: string;
  usage: { exhausted: boolean; resetsAt: string; routinesPausedUntil: string | null };
}> {
  const response = await call("/model-access");
  expect(response.status).toBe(200);
  return response.json();
}

async function pausedNotices(): Promise<BotPushIntent[]> {
  return (await fakeServer().pushedIntents()).filter(
    (intent) =>
      intent.userId === OWNER.userId && intent.template.key === "routine_allowance_paused",
  );
}

async function pushUsed(): Promise<number> {
  return (await (await call("/quota")).json<{ push: { used: number } }>()).push.used;
}

/** 用户在线程里发一条消息，等到收尾帧。 */
async function chat(botId: string, text: string): Promise<{ done: Frame; streamed: string }> {
  const ticket = await call("/ws-ticket", { method: "POST", body: { bot: botId } });
  const { ticket: value } = await ticket.json<{ ticket: string }>();
  const response = await exports.default.fetch(
    new Request(`${ORIGIN}/v1/ws?bot=${botId}&ticket=${value}`, {
      headers: { Upgrade: "websocket" },
    }),
  );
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
  const streamed = frames
    .filter((f) => f["type"] === "cf_agent_use_chat_response" && f["id"] === "u1" && !f["done"])
    .map((f) => (f["body"] ? (JSON.parse(String(f["body"])) as Frame) : {}))
    .filter((chunk) => chunk["type"] === "text-delta")
    .map((chunk) => String(chunk["delta"]))
    .join("");
  ws.close(1000);
  return { done, streamed };
}

beforeAll(async () => {
  await installSecret(env.CREDENTIAL_KEK, LOCAL_KEK);
  await installSecret(env.HOSTED_DEEPSEEK_API_KEY, fakeApiKey("deepseek", "ok"));
});

beforeEach(async () => {
  await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: false }));
  await env.BOT_CONFIG.delete("hosted");
  await env.BOT_CONFIG.delete("hostedModels");
  // 只验每日额度与 Routine 占比：领不到起步额度（起步额度也算进「当日可用总额」，见 platformAllowance 单测）。
  await fakeServer().setStarterGrantsAvailable(OWNER.userId, false);
});

afterEach(async () => {
  const { bots } = await (await call("/bots")).json<{ bots: { botId: string }[] }>();
  for (const bot of bots) await call(`/bots/${bot.botId}`, { method: "DELETE" });
  await disconnectCredentials(call);
  await runInDurableObject(ownerStub(), (_i, state) => {
    state.storage.sql.exec("DELETE FROM bot_allowance_buckets");
    state.storage.sql.exec("DELETE FROM bot_allowance_claims");
    state.storage.sql.exec("DELETE FROM bot_routine_allowance_days");
  });
  await env.BOT_CONFIG.delete("hosted");
  await env.BOT_CONFIG.delete("hostedModels");
});

describe("托管模式下的 Routine", () => {
  it("托管所有者无凭证可实例化模板：预置 Routine 开着、已排期，到点以 routine 来源运行并成功", async () => {
    expect((await modelAccess()).mode).toBe("hosted");
    const { routine } = await fromTemplate();
    expect(routine).toMatchObject({ enabled: true, nextFireAt: expect.any(String) });

    await fastForward(routine.routineId);
    const [run] = await settledRuns(routine.routineId, 1);
    expect(run).toMatchObject({ source: "routine", status: "succeeded", provider: "deepseek" });
  });

  it("Routine 来源 Run 记 routine 用途的模型；用户发起的仍走 chat 用途", async () => {
    await env.BOT_CONFIG.put(
      "hostedModels",
      JSON.stringify({ v: 1, routine: [{ provider: "deepseek", modelId: "deepseek-v4-pro" }] }),
    );
    const { bot, routine } = await fromTemplate();
    await fastForward(routine.routineId);
    const [routineRun] = await settledRuns(routine.routineId, 1);
    expect(routineRun).toMatchObject({
      source: "routine",
      status: "succeeded",
      modelId: "deepseek-v4-pro",
    });

    expect((await chat(bot.botId, "hello")).done).toMatchObject({ outcome: "completed" });
    const userRun = await runInDurableObject(ownerStub(), (_i, state) =>
      createOwnerStores(state.storage)
        .runs.listByBot(bot.botId, 50)
        .find((run) => run.source === "user"),
    );
    expect(userRun).toMatchObject({ status: "succeeded", modelId: "deepseek-flash" });
  });

  it("Routine 花费到当日上限：后续到点不派活、只推一次所有者级通知（不计推送配额）；用户发消息照常", async () => {
    // 每日 $0.10、Routine 占 1% ⇒ 上限 $0.001：一次 Routine Run（system prompt + tool 定义上万 token × $0.3/MTok）即到顶，
    // 总额度远未用完。
    await setHosted({ dailyAllowanceMicroUsd: 100_000, routineSharePercent: 1 });
    const { bot, routine } = await fromTemplate();
    expect((await modelAccess()).usage.routinesPausedUntil).toBeNull();
    const pushBefore = await pushUsed();

    await fastForward(routine.routineId);
    await settledRuns(routine.routineId, 1);
    const paused = await modelAccess();
    expect(paused.usage).toMatchObject({
      exhausted: false,
      routinesPausedUntil: paused.usage.resetsAt,
    });

    await fastForward(routine.routineId);
    await fastForward(routine.routineId);
    expect(await runsOfRoutine(routine.routineId)).toHaveLength(1);
    expect(await pausedNotices()).toEqual([
      expect.objectContaining({ thread: null, template: { key: "routine_allowance_paused" } }),
    ]);
    expect(await pushUsed()).toBe(pushBefore);
    // Routine 行没被改写：仍开着、仍排着下一次
    const detail = await (
      await call(`/bots/${bot.botId}/routines/${routine.routineId}`)
    ).json<{ routine: RoutineBody }>();
    expect(detail.routine).toMatchObject({ enabled: true, nextFireAt: expect.any(String) });

    const reply = await chat(bot.botId, "still there?");
    expect(reply.done).toMatchObject({ outcome: "completed" });
    expect(reply.streamed).toBe("Echo: still there?");
  });

  it("跨 UTC 日：Routine 当日账与每日额度换新一天，Routine 不改写即自动恢复", async () => {
    await setHosted({ dailyAllowanceMicroUsd: 100_000, routineSharePercent: 1 });
    const { routine } = await fromTemplate();
    await fastForward(routine.routineId);
    await settledRuns(routine.routineId, 1);
    await fastForward(routine.routineId);
    expect(await runsOfRoutine(routine.routineId)).toHaveLength(1);
    expect((await modelAccess()).usage.routinesPausedUntil).not.toBeNull();

    // 把「今天」的账与桶整体挪到昨天 = 时钟走过 UTC 0 点
    await runInDurableObject(ownerStub(), (_i, state) => {
      const today = new Date().toISOString().slice(0, 10);
      const yesterdayStart = Date.parse(`${today}T00:00:00.000Z`) - DAY_MS;
      const yesterday = new Date(yesterdayStart).toISOString().slice(0, 10);
      state.storage.sql.exec(
        "UPDATE bot_routine_allowance_days SET day = ? WHERE day = ?",
        yesterday,
        today,
      );
      state.storage.sql.exec(
        `UPDATE bot_allowance_buckets SET bucket_id = ?, source_ref = ?, starts_at = ?, expires_at = ?
         WHERE bucket_id = ?`,
        `daily:${yesterday}`,
        yesterday,
        new Date(yesterdayStart).toISOString(),
        `${today}T00:00:00.000Z`,
        `daily:${today}`,
      );
    });
    expect((await modelAccess()).usage.routinesPausedUntil).toBeNull();

    await fastForward(routine.routineId);
    const runs = await settledRuns(routine.routineId, 2);
    expect(runs.map((run) => run.status)).toEqual(["succeeded", "succeeded"]);
  });

  it("托管额度整体耗尽：模板可看不可启用（422 ALLOWANCE_EXHAUSTED），不发 Routine 上限通知", async () => {
    await setHosted({ dailyAllowanceMicroUsd: 0 });
    const response = await call("/bots/from-template", {
      method: "POST",
      body: { templateKey: "morning_brief", timeZone: "UTC" },
    });
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "ALLOWANCE_EXHAUSTED" });
    expect((await modelAccess()).usage).toMatchObject({
      exhausted: true,
      routinesPausedUntil: null,
    });
  });
});
