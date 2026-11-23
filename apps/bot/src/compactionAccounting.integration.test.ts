// 压缩的模型路由与记账（SIGLA-2008，ADR-0242 §3 / §8）× workerd：摘要请求关 thinking、不带 tools、`max_tokens` 3000；托管走用途
// `compaction` 的路由（两档都只用 deepseek-flash），扣总额度、不计入 Routine 日内上限；BYOK 走用户自己的 key，先调 provider 的
// `summaryModelId`、不可用时退回对话槽，调用失败照常改凭证状态；压缩记录进 `GET /usage`，托管不露美元与模型。
// 所有者用 fakeServer 的「m」账户；provider 出站落替身，`[summary:ok]` 让替身回一份摘要，`[probe:ID]` 记下请求形状。
import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { type EntitlementSnapshot } from "@sigla/agent-tooling";
import {
  buildSummaryRequest,
  EMPTY_APPROVAL_LEDGER,
  EMPTY_CONSTRAINT_LEDGER,
  type CompactionCallReceipt,
  type CompactionModelCall,
  type CompactionSummaryResult,
  type CompactionSummaryService,
} from "@sigla/bot/server";
import { FAKE_PROBE_ORIGIN, fakeApiKey, readProbedRequests } from "@sigla/model-access/testing";

import { disconnectCredentials } from "../tests/testing/credentialKit";
import { kernelOf } from "../tests/testing/ownerKernel";
import { LOCAL_KEK } from "../tests/testing/ownerKit";
import type { BotOwner } from "./owner/BotOwner";
import { createOwnerStores } from "./owner/ownerStores";

const ORIGIN = "https://bot.testnet.sigla.pro";
/** 本用例的 bot（`beforeEach` 建、`afterEach` 删）。 */
let bot = "";
const OWNER = { token: "m".repeat(43), userId: "78787878-7878-4787-8787-787878787878" };

/** 付费档：高档模型开着——聊天首选 v4-pro，压缩仍只用 flash。 */
const PREMIUM: EntitlementSnapshot = {
  planKey: "pro",
  accessUntil: "2099-01-01T00:00:00.000Z",
  version: 3,
  features: { "bot.hosted_premium_model": 1, "bot.platform_allowance_daily": 2_000_000 },
};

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

function fakeServer() {
  return env.SERVER as unknown as {
    setStarterGrantsAvailable(userId: string, available: boolean): Promise<void>;
    setEntitlement(userId: string, entitlement: EntitlementSnapshot | null): Promise<void>;
  };
}

async function installSecret(binding: unknown, value: string): Promise<void> {
  const admin = await (
    binding as Record<string, () => Promise<{ create(value: string): Promise<string> }>>
  )["SecretsStoreSecret::admin_api"]!();
  await admin.create(value).catch(() => undefined);
}

/** 所有者 DO 里的压缩服务（压缩编排 SIGLA-2010 的入口；这里直接调，验路由与记账）。 */
function summaries(instance: unknown): CompactionSummaryService {
  return kernelOf(instance).compactionSummaries;
}

/** 发一次摘要请求；片段里带探针与替身标记。 */
function summarize(probe: string, extra = ""): Promise<CompactionSummaryResult> {
  const request = buildSummaryRequest({
    ledger: EMPTY_CONSTRAINT_LEDGER,
    previousBody: null,
    segment: `[2026-11-01 · Run r1]\n[用户] 以后别碰 meme [probe:${probe}] [summary:ok] ${extra}`,
  });
  return runInDurableObject(ownerStub(), (instance) => summaries(instance).summarize(bot, request));
}

async function requestsOf(probe: string) {
  const requests = await readProbedRequests(probe);
  await fetch(`${FAKE_PROBE_ORIGIN}/requests?probe=${probe}`, { method: "DELETE" });
  return requests;
}

/** 今日额度桶已用（十进制串）。 */
function allowanceUsed(): Promise<string[]> {
  return runInDurableObject(ownerStub(), (_i, state) =>
    state.storage.sql
      .exec<{ used_usd: string }>("SELECT used_usd FROM bot_allowance_buckets ORDER BY bucket_id")
      .toArray()
      .map((row) => row.used_usd),
  );
}

function routineDays(): Promise<unknown[]> {
  return runInDurableObject(ownerStub(), (_i, state) =>
    state.storage.sql.exec("SELECT * FROM bot_routine_allowance_days").toArray(),
  );
}

async function createBot(): Promise<string> {
  const response = await call("/bots", { method: "POST", body: { name: "Keeper" } });
  expect(response.status).toBe(201);
  return (await response.json<{ bot: { botId: string } }>()).bot.botId;
}

async function connectDeepSeek(): Promise<string> {
  const response = await call("/credentials", {
    method: "POST",
    body: { provider: "deepseek", apiKey: fakeApiKey("deepseek", "ok") },
  });
  expect(response.status).toBe(201);
  return (await response.json<{ credential: { id: string } }>()).credential.id;
}

async function credentialStatus(): Promise<string | undefined> {
  const { credentials } = await (
    await call("/credentials")
  ).json<{ credentials: { status: string }[] }>();
  return credentials[0]?.status;
}

function okReceipt(result: CompactionSummaryResult): CompactionCallReceipt {
  if (!result.ok) throw new Error(`summary failed: ${JSON.stringify(result)}`);
  return result.receipt;
}

function okCall(result: CompactionSummaryResult): CompactionModelCall {
  return okReceipt(result).call;
}

/** 压缩编排落一条压缩记录（这里代它落，验 `/usage` 与记录的关联）。 */
function record(receipt: CompactionCallReceipt | null): Promise<unknown> {
  return runInDurableObject(ownerStub(), (_i, state) =>
    createOwnerStores(state.storage).compactions.insert({
      botId: bot,
      cutMessageId: "m-cut",
      summary: "## 待跟进\n无",
      ledger: EMPTY_CONSTRAINT_LEDGER,
      approvalLedger: EMPTY_APPROVAL_LEDGER,
      degraded: receipt === null,
      taintSources: [],
      modelOrigin: "preset",
      callId: receipt?.callId ?? null,
    }),
  );
}

beforeAll(async () => {
  await installSecret(env.CREDENTIAL_KEK, LOCAL_KEK);
  await installSecret(env.HOSTED_DEEPSEEK_API_KEY, fakeApiKey("deepseek", "ok"));
});

beforeEach(async () => {
  await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: false }));
  await env.BOT_CONFIG.delete("hosted");
  await env.BOT_CONFIG.delete("hostedModels");
  await env.BOT_CONFIG.delete("hostedCircuit");
  await fakeServer().setStarterGrantsAvailable(OWNER.userId, false);
  await fakeServer().setEntitlement(OWNER.userId, null);
  // 所有者行由首个带会话的请求建；摘要按 bot 落花费账
  bot = await createBot();
});

afterEach(async () => {
  const { bots } = await (await call("/bots")).json<{ bots: { botId: string }[] }>();
  for (const bot of bots) await call(`/bots/${bot.botId}`, { method: "DELETE" });
  await disconnectCredentials(call);
  await runInDurableObject(ownerStub(), (_i, state) => {
    state.storage.sql.exec("DELETE FROM bot_allowance_buckets");
    state.storage.sql.exec("DELETE FROM bot_allowance_claims");
    state.storage.sql.exec("DELETE FROM bot_routine_allowance_days");
    state.storage.sql.exec("DELETE FROM bot_entitlement_snapshot");
  });
});

describe("摘要请求的形状（ADR-0242 §3）", () => {
  it("关 thinking、不带 tools、max_tokens 3000、非流式，一次就是一次", async () => {
    const result = await summarize("shape");
    // 托管恒记预设来源（ADR-0242 §14）
    expect(result).toMatchObject({ ok: true, finishReason: "stop", modelOrigin: "preset" });
    const requests = await requestsOf("shape");
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      provider: "deepseek",
      model: "deepseek-flash",
      withTools: false,
      maxTokens: 3000,
      thinking: "disabled",
      stream: false,
    });
  });
});

describe("托管：用途 compaction", () => {
  it("扣总额度（花费 = 这次摘要的约花费），不计入 Routine 日内上限", async () => {
    const charged = okCall(await summarize("hosted"));
    expect(charged).toMatchObject({
      modelAccess: "hosted",
      provider: "deepseek",
      modelId: "deepseek-flash",
    });
    expect(charged.inputTokens).toBeGreaterThan(0);
    expect(charged.costEstimateUsd).toMatch(/^0\.\d+$/);
    expect(await allowanceUsed()).toEqual([charged.costEstimateUsd]);
    expect(await routineDays()).toEqual([]);
    const usage = await (await call("/model-access")).json<{ usage: { usedRatio: string } }>();
    expect(usage.usage.usedRatio).not.toBe("0");
  });

  it("Routine 当日上限已到顶：压缩照常发、照常扣总额度，Routine 当日账不动", async () => {
    // 每日 $0.10、Routine 占 1% ⇒ 上限 $0.001；当日 Routine 账已记 $0.002
    await env.BOT_CONFIG.put(
      "hosted",
      JSON.stringify({ v: 1, dailyAllowanceMicroUsd: 100_000, routineSharePercent: 1 }),
    );
    const day = new Date().toISOString().slice(0, 10);
    await runInDurableObject(ownerStub(), (_i, state) => {
      createOwnerStores(state.storage).routineAllowance.setSpent(day, "0.002");
    });
    const view = await (
      await call("/model-access")
    ).json<{ usage: { routinesPausedUntil: string | null } }>();
    expect(view.usage.routinesPausedUntil).not.toBeNull();
    const charged = okCall(await summarize("routine-capped"));
    expect(await allowanceUsed()).toEqual([charged.costEstimateUsd]);
    expect(await routineDays()).toEqual([expect.objectContaining({ day, spent_usd: "0.002" })]);
  });

  it("付费档也只用 deepseek-flash（聊天首选 v4-pro 不影响压缩）", async () => {
    await fakeServer().setEntitlement(OWNER.userId, PREMIUM);
    expect((await call("/bots")).status).toBe(200);
    expect(okCall(await summarize("premium"))).toMatchObject({ modelId: "deepseek-flash" });
    expect((await requestsOf("premium")).map((request) => request.model)).toEqual([
      "deepseek-flash",
    ]);
  });

  it("额度 ≤ 0：不发摘要请求", async () => {
    await env.BOT_CONFIG.put("hosted", JSON.stringify({ v: 1, dailyAllowanceMicroUsd: 1 }));
    okCall(await summarize("drain"));
    await requestsOf("drain");
    const rejected = await summarize("dry");
    expect(rejected).toEqual({
      ok: false,
      reason: "rejected",
      rejection: { reason: "allowance_exhausted", resetsAt: expect.any(String) },
    });
    expect(await requestsOf("dry")).toEqual([]);
  });

  it("托管熔断：不发摘要请求", async () => {
    await env.BOT_CONFIG.put(
      "hostedCircuit",
      JSON.stringify({
        v: 1,
        paused: true,
        day: new Date().toISOString().slice(0, 10),
        spentUsd: "31",
        budgetUsd: "30",
        checkedAt: new Date().toISOString(),
      }),
    );
    const result = await summarize("paused");
    expect(result).toMatchObject({ ok: false, reason: "rejected" });
    expect(await requestsOf("paused")).toEqual([]);
  });
});

describe("BYOK：用户自己的 key", () => {
  it("先调 DeepSeek 的 summaryModelId（deepseek-flash），不扣平台额度（每日桶照建、used 0）", async () => {
    await connectDeepSeek();
    const served = await summarize("byok");
    expect(served).toMatchObject({ ok: true, modelOrigin: "preset" });
    const byok = okCall(served);
    expect(byok).toMatchObject({
      modelAccess: "byok",
      provider: "deepseek",
      modelId: "deepseek-flash",
    });
    expect(byok.costEstimateUsd).toMatch(/^0\.\d+$/);
    // 对话槽是 v4-pro（缺省对话模型），摘要没用它
    expect((await requestsOf("byok")).map((request) => request.model)).toEqual(["deepseek-flash"]);
    // BYOK 也惰性建每日桶（ADR-0255），但模型调用不扣它
    expect(await allowanceUsed()).toEqual(["0"]);
  });

  it("summaryModelId 不可用 → 同一次调用退回对话槽的模型，记退回的那个", async () => {
    await connectDeepSeek();
    const fallback = okCall(await summarize("fallback", "[gone:deepseek-flash]"));
    expect(fallback).toMatchObject({ modelAccess: "byok", modelId: "deepseek-v4-pro" });
    expect((await requestsOf("fallback")).map((request) => request.model)).toEqual([
      "deepseek-flash",
      "deepseek-v4-pro",
    ]);
    expect(await credentialStatus()).toBe("ok");
  });

  it("调用失败照常改凭证状态；之后的摘要被拒、不再发请求", async () => {
    await connectDeepSeek();
    const failed = await summarize("invalid", "[fail:invalid]");
    expect(failed).toEqual({ ok: false, reason: "model_error", code: "invalid_key" });
    expect(await credentialStatus()).toBe("invalid_key");
    await requestsOf("invalid");
    expect(await summarize("after-invalid")).toMatchObject({
      ok: false,
      reason: "rejected",
      rejection: { reason: "invalid_key" },
    });
    expect(await requestsOf("after-invalid")).toEqual([]);
  });
});

interface UsageBody {
  buckets: { botId: string; runs: number; compactions: number; costEstimateUsd: string }[];
  totals: {
    runs: number;
    compactions: number;
    inputTokens: number;
    costEstimateUsd: string;
    unpricedCompactions: number;
  };
}

describe("GET /usage 汇总压缩记录", () => {
  const today = () => new Date().toISOString().slice(0, 10);

  it("BYOK：摘要请求的次数、token 与约花费并进当日 × bot 的桶；没发请求的降级记录不计", async () => {
    await connectDeepSeek();
    const receipt = okReceipt(await summarize("usage-byok"));
    const byok = receipt.call;
    await record(receipt);
    await record(null);
    const usage = await (await call(`/usage?from=${today()}&to=${today()}`)).json<UsageBody>();
    expect(usage.buckets).toEqual([
      expect.objectContaining({
        botId: bot,
        runs: 0,
        compactions: 1,
        costEstimateUsd: byok.costEstimateUsd,
      }),
    ]);
    expect(usage.totals).toMatchObject({
      compactions: 1,
      inputTokens: byok.inputTokens,
      costEstimateUsd: byok.costEstimateUsd,
      unpricedCompactions: 0,
    });
  });

  it("扣了钱就进用量：摘要被作废、没落压缩记录的请求照样计次", async () => {
    await connectDeepSeek();
    const voided = okCall(await summarize("usage-voided"));
    const usage = await (await call(`/usage?from=${today()}&to=${today()}`)).json<UsageBody>();
    expect(usage.totals).toMatchObject({
      compactions: 1,
      costEstimateUsd: voided.costEstimateUsd,
    });
  });

  it("托管：只给次数与 token，wire 不含美元数、provider 与模型 id", async () => {
    const receipt = okReceipt(await summarize("usage-hosted"));
    const hosted = receipt.call;
    await record(receipt);
    const response = await call(`/usage?from=${today()}&to=${today()}`);
    const wire = await response.text();
    const usage = JSON.parse(wire) as UsageBody;
    expect(usage.totals).toMatchObject({
      compactions: 1,
      inputTokens: hosted.inputTokens,
      costEstimateUsd: "0",
      unpricedCompactions: 0,
    });
    expect(wire).not.toContain(hosted.costEstimateUsd!);
    for (const leaked of ["deepseek", "flash"]) expect(wire).not.toContain(leaked);
  });
});
