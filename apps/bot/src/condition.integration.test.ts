// 条件 Routine + 风控巡检模板（SIGLA-1661）× workerd：HTTP 建条件 Routine → 每档一个检查节拍（Agents SDK 一次性
// schedule，拨到已到期再跑 alarm = 快进时钟）→ 首拍定基线、下一拍命中以 routine 来源派活（hits 随附、模型收到 hits
// 段落、不挂 propose tool）→ 再下一拍持续成立不再派活。出站 HL / provider 请求落到 `@sigla/bot/testing` 的替身。
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { type AgentRuntime, type Run } from "@sigla/bot/server";
import { fakeApiKey } from "@sigla/model-access/testing";
import { TEMPLATE_ROUTINE_TRIGGERS } from "@sigla/routines/server";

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

function threadOf(botId: string) {
  return runInDurableObject(ownerStub(), (instance) =>
    (kernelOf(instance) as unknown as { runtime: AgentRuntime }).runtime.thread(botId),
  );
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

describe("条件 Routine（HTTP）", () => {
  it("建条件 Routine：挂上该档的检查节拍（此刻之后、≤ 1 个间隔）；关掉 / 删掉撤节拍", async () => {
    const botId = await createBot();
    const created = await call(`/bots/${botId}/routines`, {
      method: "POST",
      body: { name: "Margin", task: "explain", trigger: HOLDING, modelSlot: "check" },
    });
    expect(created.status).toBe(201);
    const { routine } = await created.json<{ routine: { routineId: string; nextFireAt: null } }>();
    expect(routine.nextFireAt).toBeNull();
    const [tick] = await tickJobs();
    expect(tick?.time).toBeGreaterThan(Date.now());
    expect(tick!.time - Date.now()).toBeLessThanOrEqual(5 * 60_000);

    await call(`/bots/${botId}/routines/${routine.routineId}`, {
      method: "PATCH",
      body: { enabled: false },
    });
    expect(await tickJobs()).toEqual([]);
    await call(`/bots/${botId}/routines/${routine.routineId}`, {
      method: "PATCH",
      body: { enabled: true },
    });
    expect(await tickJobs()).toHaveLength(1);
    await call(`/bots/${botId}/routines/${routine.routineId}`, { method: "DELETE" });
    expect(await tickJobs()).toEqual([]);
  });

  it("币种按当次 meta 校验：不在主 DEX → 422 UNKNOWN_COIN", async () => {
    const botId = await createBot();
    const response = await call(`/bots/${botId}/routines`, {
      method: "POST",
      body: {
        name: "NVDA",
        task: "explain",
        trigger: {
          ...HOLDING,
          conditions: [
            { kind: "price_cross", v: 1, coin: "xyz:NVDA", direction: "above", price: "200" },
          ],
        },
      },
    });
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "UNKNOWN_COIN" });
  });

  it("风控巡检模板：实例化即开（5 min、巡检槽、四条默认条件），挂上 5 min 节拍", async () => {
    await connectModel();
    const response = await call("/bots/from-template", {
      method: "POST",
      body: { templateKey: "risk_watch", timeZone: "Asia/Shanghai" },
    });
    expect(response.status).toBe(201);
    const { routine } = await response.json<{ routine: { trigger: unknown; modelSlot: string } }>();
    expect(routine).toMatchObject({
      modelSlot: "check",
      trigger: TEMPLATE_ROUTINE_TRIGGERS.risk_watch,
    });
    const [tick] = await tickJobs();
    expect(tick?.payload).toContain('"intervalMin":5');
  });
});

describe("检查节拍（快进时钟）", () => {
  it("当下已成立：首拍定基线 → 下一拍命中派活（hits 随附、模型收到 hits 段落、不挂 propose tool）→ 再下一拍不再派活", async () => {
    await connectModel();
    const botId = await createBot();
    const created = await call(`/bots/${botId}/routines`, {
      method: "POST",
      body: { name: "Margin", task: "[tools] explain", trigger: HOLDING, modelSlot: "check" },
    });
    const { routine } = await created.json<{ routine: { routineId: string } }>();

    const first = await fastForwardTick(5);
    expect(first).toBeGreaterThan(Date.now());
    expect(await runsOfRoutine(routine.routineId)).toEqual([]);

    await fastForwardTick(5);
    const run = await settledRun(routine.routineId);
    expect(run).toMatchObject({
      source: "routine",
      modelSlot: "check",
      status: "succeeded",
      hits: [
        {
          conditionIndex: 0,
          kind: "margin_ratio",
          coin: null,
          observed: "0.0500",
          threshold: "0.05",
        },
      ],
    });
    const thread = await threadOf(botId);
    const input = thread.messages.find((message) => message.id === run.firstMessageId);
    expect(input?.role).toBe("user");
    expect(input?.text).toContain("[tools] explain");
    expect(input?.text).toContain("account margin ratio: 0.0500, threshold 0.05");
    const reply = thread.messages.find((message) => message.id === run.lastMessageId);
    expect(reply?.text).toContain("hl__get_account");
    expect(reply?.text).not.toContain("propose_routine");

    const runsView = await (
      await call(`/bots/${botId}/runs`)
    ).json<{ runs: { hits: unknown }[] }>();
    expect(runsView.runs[0]?.hits).toEqual(run.hits);

    await fastForwardTick(5);
    expect(await runsOfRoutine(routine.routineId)).toHaveLength(1);
    const detail = await (
      await call(`/bots/${botId}/routines/${routine.routineId}`)
    ).json<{
      routine: { lastCheckedAt: string | null; lastError: null; checkUnavailable: boolean };
    }>();
    expect(detail.routine).toMatchObject({ lastError: null, checkUnavailable: false });
    expect(detail.routine.lastCheckedAt).not.toBeNull();
  });

  it("没接模型（凭证不可用）：节拍照走、不检查不派活", async () => {
    const botId = await createBot();
    const created = await call(`/bots/${botId}/routines`, {
      method: "POST",
      body: { name: "Margin", task: "explain", trigger: HOLDING },
    });
    const { routine } = await created.json<{ routine: { routineId: string } }>();
    await fastForwardTick(5);
    await fastForwardTick(5);
    expect(await runsOfRoutine(routine.routineId)).toEqual([]);
    expect(await tickJobs()).toHaveLength(1);
  });
});
