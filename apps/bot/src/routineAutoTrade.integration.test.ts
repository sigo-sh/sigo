// Routine 自动写端到端（SIGLA-1835，ADR-0218 §5）：真所有者 DO + 真委托授权（手机会话真签 approveAgent）+ 写管线，HL 落到
// fakeHyperliquid 替身。Routine 到点（快进 schedule）→ 模型按 task 调 `hl__place_order` → 四条件全满足即策略放行执行；
// 预算不够转审批、投推送意图。模型侧用 provider 替身的 `[tool:NAME@{json}]` 脚本。
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { type Run } from "@sigla/bot/server";
import { fakeApiKey } from "@sigla/model-access/testing";
import type { BotPushIntent } from "@sigla/notifications/contract";
import type { AttestedAgentAuthorization, TradingPolicyView } from "@sigla/trade-execution/server";
import { signAgentApprovalForTest } from "@sigla/trade-execution/testing";

import { answerTrade, callExecution, setRoutineAutoTrade } from "../tests/testing/execution";
import { kernelOf } from "../tests/testing/ownerKernel";
import type { BotOwner } from "./owner/BotOwner";
import { createOwnerStores } from "./owner/ownerStores";
import { ROUTINE_FIRE_CALLBACK } from "./owner/routineAlarms";

const ORIGIN = "https://bot.testnet.sigla.pro";
/**
 * 钱包私钥已知的 mobile 会话（tests/fakeServer.js）：能真签 approveAgent、能把档位调到闸内自动。用独立所有者 + 独立 master
 *（anvil #2）：HL 替身的 agent 名册按 master 记、同名 `sigla-bot` 互相顶替，与别的测试文件共用钱包会在全量并跑时被顶掉。
 */
const PHONE = { token: "7".repeat(43), userId: "77777777-7777-4777-8777-777777777777" };
const MASTER_PRIVATE_KEY = "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a";
const LOCAL_KEK = `1:${btoa(String.fromCharCode(...new Uint8Array(32).fill(42)))}`;
const SCHEDULE = { type: "schedule", v: 1, cadence: "daily", time: "08:00", tz: "UTC" };
const ORDER = { coin: "BTC", side: "buy", notionalUsd: "50", orderType: "market" };

function call(path: string, init: { method?: string; body?: unknown } = {}) {
  return exports.default.fetch(
    new Request(ORIGIN + "/v1" + path, {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bearer ${PHONE.token}`,
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    }),
  );
}

function ownerStub() {
  return env.BOT_OWNER.getByName(PHONE.userId) as unknown as DurableObjectStub<BotOwner>;
}

beforeAll(async () => {
  for (const [binding, value] of [[env.CREDENTIAL_KEK, LOCAL_KEK]] as const) {
    const secrets = binding as unknown as Record<
      string,
      () => Promise<{ create(value: string): Promise<string> }>
    >;
    const admin = await secrets["SecretsStoreSecret::admin_api"]!();
    await admin.create(value).catch(() => undefined);
  }
});

beforeEach(async () => {
  await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: false }));
});

afterEach(async () => {
  const { bots } = await (await call("/bots")).json<{ bots: { botId: string }[] }>();
  for (const bot of bots) await call(`/bots/${bot.botId}`, { method: "DELETE" });
  // 本文件的所有者专用，但用例之间仍要还原默认策略（每条用例自己调档）
  const { defaults } = await (
    await callExecution(PHONE, "/trading-policy")
  ).json<TradingPolicyView>();
  await callExecution(PHONE, "/trading-policy", { method: "PUT", body: { policy: defaults } });
});

async function activateTrading(): Promise<void> {
  const issued = await callExecution(PHONE, "/delegations/hl/requests", { method: "POST" });
  if (issued.status === 409) return; // 前一条用例已激活
  const { request } = await issued.json<{ request: AttestedAgentAuthorization }>();
  const submitted = await callExecution(
    PHONE,
    `/delegations/requests/${request.request.requestId}/submit`,
    {
      method: "POST",
      body: await signAgentApprovalForTest(MASTER_PRIVATE_KEY, request.request),
    },
  );
  expect(submitted.status).toBe(200);
}

async function autoMode(): Promise<void> {
  const { policy } = await (
    await callExecution(PHONE, "/trading-policy")
  ).json<TradingPolicyView>();
  const saved = await callExecution(PHONE, "/trading-policy", {
    method: "PUT",
    body: { policy: { ...policy, mode: "auto" } },
  });
  expect(saved.status).toBe(200);
}

async function createSkill(name: string): Promise<{ skillId: string }> {
  const response = await call("/skills", {
    method: "POST",
    body: {
      name,
      title: "DCA",
      description: "How to place the routine's DCA order.",
      body: "1. Read the market with a Hyperliquid tool.\n2. Place the order with `hl__place_order`.",
    },
  });
  expect(response.status).toBe(201);
  return (await response.json<{ skill: { skillId: string } }>()).skill;
}

async function botWithRoutine(task: string, budgetUsd: string | null) {
  const credential = await call("/credentials", {
    method: "POST",
    body: {
      provider: "deepseek",
      apiKey: fakeApiKey("deepseek", "ok"),
    },
  });
  // 同一所有者跨用例复用：已连过回 409
  expect([201, 409]).toContain(credential.status);
  const created = await call("/bots", { method: "POST", body: { name: "Trader" } });
  const { bot } = await created.json<{ bot: { botId: string } }>();
  const routine = await call(`/bots/${bot.botId}/routines`, {
    method: "POST",
    body: {
      name: "DCA",
      task,
      trigger: SCHEDULE,
    },
  });
  expect(routine.status).toBe(201);
  const { routine: view } = await routine.json<{ routine: { routineId: string } }>();
  // 授权住执行环境：手机会话在那边开
  if (budgetUsd !== null)
    expect((await setRoutineAutoTrade(PHONE, view.routineId, budgetUsd)).status).toBe(200);
  return { botId: bot.botId, routineId: view.routineId };
}

/** 快进：把这条 Routine 的 job 拨到刚到期并跑 alarm（同 routine.integration.test.ts）。 */
async function fire(routineId: string): Promise<void> {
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

async function settledRun(routineId: string): Promise<Run> {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    const [run] = await runInDurableObject(ownerStub(), (_i, state) =>
      createOwnerStores(state.storage).runs.listByRoutine(routineId, 5),
    );
    if (run && run.status !== "running") return run;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("routine run did not settle");
}

/** 等 Queue 把推送意图送到替身消费者（tests/fakeServer.js 收进内存）。 */
async function pushedFor(approvalId: string): Promise<BotPushIntent> {
  const server = env.SERVER as unknown as { pushedIntents(): Promise<BotPushIntent[]> };
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const found = (await server.pushedIntents()).find(
      (intent) => intent.intentId === `approval:${approvalId}`,
    );
    if (found !== undefined) return found;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("routine approval push did not arrive");
}

/** 该 bot 的全部审批（状态 / 谁放行的 / 理由码 / 来源 Run）。 */
function approvalsOf(botId: string) {
  return runInDurableObject(ownerStub(), (_i, state) =>
    state.storage.sql
      .exec<{ id: string }>(
        "SELECT approval_id AS id FROM bot_approvals WHERE bot_id = ? ORDER BY created_at",
        botId,
      )
      .toArray()
      .map(({ id }) => createOwnerStores(state.storage).approvals.get(id)!),
  );
}

describe("Routine 自动写（SIGLA-1835）", () => {
  it("四条件全满足：Routine Run 经模型调 hl__place_order，策略放行直接执行（不建待确认卡）", async () => {
    await activateTrading();
    await autoMode();
    const { botId, routineId } = await botWithRoutine(
      `[tool:hl__place_order@${JSON.stringify(ORDER)}] buy`,
      "200",
    );
    await fire(routineId);
    const run = await settledRun(routineId);
    expect(run).toMatchObject({ source: "routine", status: "succeeded" });
    const calls = await runInDurableObject(ownerStub(), (_i, state) =>
      createOwnerStores(state.storage).runs.listToolCalls(run.runId),
    );
    expect(calls).toEqual([expect.objectContaining({ tool: "hl__place_order", ok: true })]);
    const approvals = await approvalsOf(botId);
    expect(approvals).toEqual([
      expect.objectContaining({ status: "executed", decidedBy: "policy", sourceRunId: run.runId }),
    ]);
    // 回读的 Run 标签（SIGLA-2019）：coin 来自 tool 入参，oid 只有写回执里有（入参不带 oid）
    const labels = await runInDurableObject(ownerStub(), (_i, state) =>
      createOwnerStores(state.storage).runLabels.of(run.runId),
    );
    expect(labels.coins).toEqual(["BTC"]);
    expect(labels.oids).toHaveLength(1);
  });

  it("开放目录：Routine 读过未钉版 skill 后自动下单仍放行（写闸四条件，ADR-0370）", async () => {
    await activateTrading();
    await autoMode();
    const skill = await createSkill("routine-dca");
    // 目录里有一份可信 skill、没有 skillRefs（引用的预载不再参与）；模型先 read_skill 再下单
    const { botId, routineId } = await botWithRoutine(
      `[tool:read_skill@${JSON.stringify({ name: "routine-dca" })}][tool:hl__place_order@${JSON.stringify(ORDER)}] buy`,
      "200",
    );
    await fire(routineId);
    const run = await settledRun(routineId);
    expect(run).toMatchObject({ source: "routine", status: "succeeded" });
    expect(run.loadedSkills).toEqual([
      { skillId: skill.skillId, version: 1, trust: "trusted", origin: "owner_edit" },
    ]);
    const calls = await runInDurableObject(ownerStub(), (_i, state) =>
      createOwnerStores(state.storage).runs.listToolCalls(run.runId),
    );
    expect(calls).toEqual([
      expect.objectContaining({ tool: "read_skill", ok: true }),
      expect.objectContaining({ tool: "hl__place_order", ok: true }),
    ]);
    expect(await approvalsOf(botId)).toEqual([
      expect.objectContaining({ status: "executed", decidedBy: "policy", sourceRunId: run.runId }),
    ]);
  });

  it("模型给的入参违反写 tool 契约（市价单多带 tif）：tool 回可读的 invalid_input + 原因，不被 SDK 拦成「An error occurred.」", async () => {
    await activateTrading();
    await autoMode();
    const { botId, routineId } = await botWithRoutine(
      `[tool:hl__place_order@${JSON.stringify({ ...ORDER, tif: "Ioc" })}] buy`,
      "200",
    );
    await fire(routineId);
    const run = await settledRun(routineId);
    const calls = await runInDurableObject(ownerStub(), (_i, state) =>
      createOwnerStores(state.storage).runs.listToolCalls(run.runId),
    );
    expect(calls).toEqual([
      expect.objectContaining({ tool: "hl__place_order", errorCode: "invalid_input" }),
    ]);
    const thread = await runInDurableObject(ownerStub(), (instance) =>
      (
        kernelOf(instance) as unknown as {
          runtime: { thread(botId: string): Promise<{ messages: { text: string }[] }> };
        }
      ).runtime.thread(botId),
    );
    expect(JSON.stringify(thread.messages)).not.toContain("An error occurred.");
    expect(await approvalsOf(botId)).toEqual([]);
  });

  it("缺 ②（每笔确认档）：Routine 下单转审批，投 routine_approval 推送（深链到该 Run 的输入消息）", async () => {
    await activateTrading();
    const { botId, routineId } = await botWithRoutine(
      `[tool:hl__place_order@${JSON.stringify(ORDER)}] buy`,
      "200",
    );
    await fire(routineId);
    const run = await settledRun(routineId);
    const [approval] = await approvalsOf(botId);
    expect(approval).toMatchObject({
      status: "pending",
      reasonCodes: ["per_trade_confirmation"],
      sourceRunId: run.runId,
    });
    expect(await pushedFor(approval!.id)).toMatchObject({
      kind: "bot",
      template: { key: "routine_approval", reason: "needs_review" },
      thread: { botId, messageId: run.firstMessageId },
    });
  });
});

// 自定义端点（SIGLA-1996，ADR-0241 §5）：端点上的 Run 下单一律走确认卡；端点写进线程的内容让同线程后续的预设 Run 也转人审。
// 端点用 provider 替身的自定义端点 Host（OpenAI Chat Completions 形状，同样认 `[tool:…]` 脚本）。
describe("自定义端点的交易写（SIGLA-1996）", () => {
  const ENDPOINT = "https://llm.fake-endpoint.dev/v1";

  beforeEach(async () => {
    await env.BOT_CONFIG.put("features", JSON.stringify({ v: 1, customEndpoints: true }));
  });

  afterEach(async () => {
    // 槽切回 DeepSeek 再删端点，别的用例照旧用预设
    const { credentials } = await (
      await call("/credentials")
    ).json<{ credentials: { id: string; provider: string }[] }>();
    const deepseek = credentials.find((item) => item.provider === "deepseek");
    if (deepseek !== undefined) {
      const choice = { credentialId: deepseek.id, modelId: "deepseek-v4-pro" };
      await call("/model-slots", { method: "PUT", body: { chat: choice, check: choice } });
    }
    for (const item of credentials.filter((entry) => entry.provider === "custom")) {
      await call(`/credentials/${item.id}`, { method: "DELETE" });
    }
    await env.BOT_CONFIG.delete("features");
  });

  async function useEndpointSlots(): Promise<string> {
    const added = await call("/custom-endpoints", {
      method: "POST",
      body: {
        baseUrl: ENDPOINT,
        apiKey: fakeApiKey("custom", "ok"),
        models: ["fake-chat"],
      },
    });
    expect(added.status).toBe(201);
    const { credential } = await added.json<{ credential: { id: string } }>();
    const choice = { credentialId: credential.id, modelId: "fake-chat" };
    const slots = await call("/model-slots", {
      method: "PUT",
      body: { chat: choice, check: choice },
    });
    expect(slots.status).toBe(200);
    return credential.id;
  }

  async function usePresetSlots(): Promise<void> {
    const { credentials } = await (
      await call("/credentials")
    ).json<{ credentials: { id: string; provider: string }[] }>();
    const deepseek = credentials.find((item) => item.provider === "deepseek")!;
    const choice = { credentialId: deepseek.id, modelId: "deepseek-v4-pro" };
    const slots = await call("/model-slots", {
      method: "PUT",
      body: { chat: choice, check: choice },
    });
    expect(slots.status).toBe(200);
  }

  it("端点上的 Routine Run：闸内自动档 + 允许自动下单 + 预算够，仍建确认卡（custom_endpoint），Run 记 provider = custom", async () => {
    await activateTrading();
    await autoMode();
    const { botId, routineId } = await botWithRoutine(
      `[tool:hl__place_order@${JSON.stringify(ORDER)}] buy`,
      "200",
    );
    await useEndpointSlots();
    await fire(routineId);
    const run = await settledRun(routineId);
    expect(run).toMatchObject({ provider: "custom", modelOrigin: "custom" });
    const [approval] = await approvalsOf(botId);
    expect(approval).toMatchObject({
      status: "pending",
      reasonCodes: ["custom_endpoint"],
      sourceRunId: run.runId,
    });
    // 锁屏原因单独一种（SIGLA-1997）：不说成通用的「待确认」
    expect(await pushedFor(approval!.id)).toMatchObject({
      kind: "bot",
      template: { key: "routine_approval", reason: "custom_endpoint" },
    });
  });

  it("跨 Run：同线程留有端点输出时，切回预设的 Run 也转人审；别的线程（无端点输出）照常自动执行", async () => {
    await activateTrading();
    await autoMode();
    const task = `[tool:hl__place_order@${JSON.stringify(ORDER)}] buy`;
    const tainted = await botWithRoutine(task, "200");
    await useEndpointSlots();
    await fire(tainted.routineId);
    const endpointRun = await settledRun(tainted.routineId);
    expect(endpointRun.modelOrigin).toBe("custom");
    expect(endpointRun.lastMessageId).not.toBeNull();

    // 拒掉端点那张卡：同意图的待确认卡会被下一轮复用，判不出下一轮自己的闸结论（交易审批在执行环境结算，SIG-88）
    const [endpointCard] = await approvalsOf(tainted.botId);
    const rejected = await answerTrade(PHONE, endpointCard!.id, false);
    expect(rejected.status).toBe(200);

    await usePresetSlots();
    // 同一 Routine 再触发一次：这次跑在 DeepSeek 上，线程里还有上一轮端点的回复
    await fire(tainted.routineId);
    const presetRun = await (async () => {
      for (let attempt = 0; attempt < 150; attempt += 1) {
        const runs = await runInDurableObject(ownerStub(), (_i, state) =>
          createOwnerStores(state.storage).runs.listByRoutine(tainted.routineId, 5),
        );
        const next = runs.find(
          (item) => item.runId !== endpointRun.runId && item.status !== "running",
        );
        if (next !== undefined) return next;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error("second routine run did not settle");
    })();
    // 端点来源落在 Run 的持久位上（SIGLA-2025）：过闸读它，不靠内存判定；不并进污染位（卡片不标「读过第三方文本」）
    expect(presetRun).toMatchObject({
      provider: "deepseek",
      modelOrigin: "preset",
      customContext: true,
      tainted: false,
    });
    const approvals = await approvalsOf(tainted.botId);
    expect(approvals.find((item) => item.sourceRunId === presetRun.runId)).toMatchObject({
      status: "pending",
      reasonCodes: ["custom_endpoint"],
    });

    // 另一个 bot 的线程从没进过端点输出：四条件满足即策略放行
    const clean = await botWithRoutine(task, "200");
    await fire(clean.routineId);
    const cleanRun = await settledRun(clean.routineId);
    expect(cleanRun).toMatchObject({ modelOrigin: "preset", customContext: false });
    expect(await approvalsOf(clean.botId)).toEqual([
      expect.objectContaining({
        status: "executed",
        decidedBy: "policy",
        sourceRunId: cleanRun.runId,
      }),
    ]);
  });
});
