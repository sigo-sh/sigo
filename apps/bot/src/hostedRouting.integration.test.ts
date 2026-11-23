// 托管路由与档位（SIGLA-1950，ADR-0239 §2 / §3 / §6）：free 档首选 OpenCode Go 经平台中转、按影子价扣额度，Go 出错同一次调用切
// DeepSeek 直连（ADR-0312，SIG-36）；首选候选不可用时同一次调用由备选完成、Run 记实际服务的候选；KV
// `hostedModels` 非法 fail-closed 用代码缺省、合法下一次调用即生效；托管 Run 的 wire 不含 provider / 模型 id / 美元花费
// （BYOK 照旧，SIGLA-2030）；
// 会话带 `bot.hosted_premium_model` 的所有者走高档候选，Routine（无会话）读 DO 缓存的权益快照。所有者用 fakeServer 的「h」账户。
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { type EntitlementSnapshot } from "@sigla/agent-tooling";
import { type Run } from "@sigla/bot/server";
import {
  FAKE_HOSTED_OPENCODE_GO_BASE_URL,
  FAKE_PROBE_ORIGIN,
  fakeApiKey,
  readProbedRequests,
  type ProbedRequest,
} from "@sigla/model-access/testing";
import { safeBN } from "@sigla/shared-kernel/server";

import { disconnectCredentials } from "../tests/testing/credentialKit";
import { kernelOf } from "../tests/testing/ownerKernel";
import { LOCAL_KEK } from "../tests/testing/ownerKit";
import { expectPricedRun } from "../tests/testing/runCost";
import { isThreadFrame, mergedThread } from "../tests/testing/threadFrames";
import type { BotOwner } from "./owner/BotOwner";
import { createOwnerStores } from "./owner/ownerStores";
import { ROUTINE_FIRE_CALLBACK } from "./owner/routineAlarms";

const ORIGIN = "https://bot.testnet.sigla.pro";
const OWNER = { token: "h".repeat(43), userId: "12121212-1212-4121-8121-121212121212" };
const PRO = { provider: "deepseek", modelId: "deepseek-v4-pro" };
const FLASH = { provider: "deepseek", modelId: "deepseek-flash" };
const GO_FLASH = { provider: "opencode_go", modelId: "deepseek-v4.1-flash" };

/** 付费档：开高档模型、每日额度 $2。 */
const PREMIUM: EntitlementSnapshot = {
  planKey: "pro",
  accessUntil: "2099-01-01T00:00:00.000Z",
  version: 7,
  features: { "bot.hosted_premium_model": 1, "bot.platform_allowance_daily": 2_000_000 },
};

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

function fakeServer() {
  return env.SERVER as unknown as {
    setStarterGrantsAvailable(userId: string, available: boolean): Promise<void>;
    setEntitlement(userId: string, entitlement: EntitlementSnapshot | null): Promise<void>;
  };
}

function ownerStub() {
  return env.BOT_OWNER.getByName(OWNER.userId) as unknown as DurableObjectStub<BotOwner>;
}

interface SecretAdmin {
  create(value: string): Promise<string>;
  delete(id: string): Promise<void>;
}

function secretAdmin(binding: unknown): Promise<SecretAdmin> {
  return (binding as Record<string, () => Promise<SecretAdmin>>)[
    "SecretsStoreSecret::admin_api"
  ]!();
}

/** 监听所有者 DO 的 `hosted_spend` 指标写入（平台日预算熔断的原料，ADR-0239 §8）：回收集到的花费（USD 十进制串）。 */
async function watchHostedSpend(): Promise<{ costs: string[]; restore: () => void }> {
  const costs: string[] = [];
  let restore = () => undefined as void;
  await runInDurableObject(ownerStub(), (instance) => {
    const metrics = (
      kernelOf(instance) as unknown as { metrics: { hostedSpend(s: { costUsd: string }): void } }
    ).metrics;
    const spy = vi.spyOn(metrics, "hostedSpend").mockImplementation((spend) => {
      costs.push(spend.costUsd);
    });
    restore = () => spy.mockRestore();
  });
  return { costs, restore };
}

async function installSecret(binding: unknown, value: string): Promise<void> {
  await (await secretAdmin(binding)).create(value).catch(() => undefined);
}

async function setRoutes(config: unknown): Promise<void> {
  await env.BOT_CONFIG.put("hostedModels", JSON.stringify(config));
}

async function createBot(): Promise<string> {
  const response = await call("/bots", { method: "POST", body: { name: "Scout" } });
  expect(response.status).toBe(201);
  return (await response.json<{ bot: { botId: string } }>()).bot.botId;
}

/** console.warn 里记下的托管切换事件。 */
function failoverEvents(warn: { mock: { calls: unknown[][] } }): Record<string, unknown>[] {
  return warn.mock.calls
    .map(([line]) => String(line))
    .filter((line) => line.includes('"hosted_model_failover"'))
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

function runsOf(botId: string): Promise<Run[]> {
  return runInDurableObject(ownerStub(), (_i, state) =>
    createOwnerStores(state.storage).runs.listByBot(botId, 50),
  );
}

/** 用户在线程里发一条消息，等到收尾帧；回收尾帧与流出的正文。 */
async function chat(
  botId: string,
  text: string,
): Promise<{ done: Frame; streamed: string; frames: Frame[] }> {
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
    const deadline = Date.now() + 20_000;
    for (;;) {
      const found = probe();
      if (found !== undefined) return found;
      if (Date.now() > deadline) throw new Error("timed out waiting for frames");
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  };
  await until(() => frames.find(isThreadFrame));
  const requestId = crypto.randomUUID();
  ws.send(
    JSON.stringify({
      type: "cf_agent_use_chat_request",
      id: requestId,
      init: {
        method: "POST",
        body: JSON.stringify({
          trigger: "submit-message",
          messages: [{ id: `m-${requestId}`, role: "user", parts: [{ type: "text", text }] }],
          sessionToken: OWNER.token,
        }),
      },
    }),
  );
  const done = await until(() =>
    frames.find(
      (f) =>
        f["type"] === "cf_agent_use_chat_response" && f["id"] === requestId && f["done"] === true,
    ),
  );
  const streamed = frames
    .filter(
      (f) => f["type"] === "cf_agent_use_chat_response" && f["id"] === requestId && !f["done"],
    )
    .map((f) => (f["body"] ? (JSON.parse(String(f["body"])) as Frame) : {}))
    .filter((chunk) => chunk["type"] === "text-delta")
    .map((chunk) => String(chunk["delta"]))
    .join("");
  ws.close(1000);
  return { done, streamed, frames };
}

/** 按两壳实际用的线程协议 v2 连上，取首帧全量快照（末条 bot 消息上带 Run 摘要）。 */
async function threadSnapshot(botId: string): Promise<string> {
  const ticket = await call("/ws-ticket", { method: "POST", body: { bot: botId } });
  const { ticket: value } = await ticket.json<{ ticket: string }>();
  const response = await exports.default.fetch(
    new Request(`${ORIGIN}/v1/ws?bot=${botId}&ticket=${value}`, {
      headers: { Upgrade: "websocket" },
    }),
  );
  const ws = response.webSocket!;
  const frames: string[] = [];
  ws.addEventListener("message", (event) => frames.push(String(event.data)));
  ws.accept();
  const deadline = Date.now() + 10_000;
  for (;;) {
    const sync = frames.find((frame) => frame.includes('"sigla_thread_sync"'));
    if (sync !== undefined) {
      ws.close(1000);
      return sync;
    }
    if (Date.now() > deadline) throw new Error("no thread snapshot");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** `bot_context_budget` 的原始行（anchor + 溢出标记）。 */
async function budgetRow(botId: string): Promise<Record<string, unknown> | null> {
  const rows = await runInDurableObject(ownerStub(), (_i, state) =>
    state.storage.sql.exec("SELECT * FROM bot_context_budget WHERE bot_id = ?", botId).toArray(),
  );
  return (rows[0] as Record<string, unknown> | undefined) ?? null;
}

/** 线程 wire 上出现过的全部 Run 摘要 `costUsd` 值（去重；帧里可能是转义过的嵌套 JSON）。null 记作 "null"。 */
function costsOnThreadWire(wire: string): string[] {
  const values = [...wire.matchAll(/\\*"costUsd\\*":\s*(null|\\*"([^"\\]*)\\*")/g)].map(
    (match) => match[2] ?? "null",
  );
  return [...new Set(values)];
}

/** 最近一次 Run（线程里最后一条）。 */
async function latestRun(botId: string): Promise<Run> {
  const [run] = await runsOf(botId);
  if (run === undefined) throw new Error("no run");
  return run;
}

/** 快进 Routine：把它的 job 与 `next_fire_at` 拨到「刚到期」，跑一次 alarm（同 hostedRoutine.integration）。 */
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

async function settledRoutineRun(routineId: string): Promise<Run> {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    const [run] = await runInDurableObject(ownerStub(), (_i, state) =>
      createOwnerStores(state.storage).runs.listByRoutine(routineId, 5),
    );
    if (run !== undefined && run.status !== "running") return run;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("routine run did not settle");
}

/** 所有者各额度桶已用之和（美元，十进制串）。 */
async function allowanceUsedUsd(): Promise<string> {
  const used = await runInDurableObject(ownerStub(), (_i, state) =>
    state.storage.sql
      .exec<{ used_usd: string }>("SELECT used_usd FROM bot_allowance_buckets")
      .toArray()
      .map((row) => row.used_usd),
  );
  return used.reduce((sum, value) => sum.plus(value), safeBN(0)).toString();
}

/** 取回一个探针记下的出站请求并清掉日志。 */
async function probed(probe: string): Promise<ProbedRequest[]> {
  const requests = await readProbedRequests(probe);
  await fetch(`${FAKE_PROBE_ORIGIN}/requests?probe=${probe}`, { method: "DELETE" });
  return requests;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

beforeAll(async () => {
  await installSecret(env.CREDENTIAL_KEK, LOCAL_KEK);
  await installSecret(env.HOSTED_DEEPSEEK_API_KEY, fakeApiKey("deepseek", "ok"));
});

beforeEach(async () => {
  await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: false }));
  await env.BOT_CONFIG.delete("hosted");
  await env.BOT_CONFIG.delete("hostedModels");
  await fakeServer().setStarterGrantsAvailable(OWNER.userId, false);
  await fakeServer().setEntitlement(OWNER.userId, null);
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
  await env.BOT_CONFIG.delete("hostedModels");
  await fakeServer().setEntitlement(OWNER.userId, null);
});

describe("故障切换：首选不可用时同一次调用换下一候选", () => {
  it(
    "首选返回上游错误（503）→ 备选完成回复；Run 记实际服务的候选、按它的价扣账",
    { timeout: 40_000 },
    async () => {
      await setRoutes({ v: 1, chat: [PRO, FLASH] });
      const bot = await createBot();
      const { done, streamed } = await chat(bot, "[down:deepseek-v4-pro] hello");
      expect(done).toMatchObject({ outcome: "completed" });
      expect(streamed).toBe("Echo: [down:deepseek-v4-pro] hello");
      const run = await latestRun(bot);
      expect(run).toMatchObject({ status: "succeeded", modelAccess: "hosted", ...FLASH });
      // 按 deepseek-flash 价计费（首选没有用量，不计费）
      expectPricedRun(run);
    },
  );

  it("首选模型不可用（404）同理；候选全挂 → Run 以 model_error 收尾", async () => {
    await setRoutes({ v: 1, chat: [PRO, FLASH] });
    const bot = await createBot();
    expect((await chat(bot, "[gone:deepseek-v4-pro] hi")).done).toMatchObject({
      outcome: "completed",
    });
    expect(await latestRun(bot)).toMatchObject(FLASH);

    const failed = await chat(bot, "[gone:deepseek-v4-pro] [gone:deepseek-flash] hi");
    expect(failed.done).toMatchObject({ outcome: "error" });
    expect(await latestRun(bot)).toMatchObject({
      status: "failed",
      failureReason: "model_error",
    });
  });
});

describe("免费档首选 OpenCode Go 经平台中转（ADR-0312，SIG-36）", () => {
  // 中转 token 只在本组用例期间存在：Secrets Store 在测试文件之间共享，常驻会让别的文件的托管缺省路由也走 Go
  let goKeyId: string | null = null;
  beforeEach(async () => {
    goKeyId = await secretAdmin(env.HOSTED_OPENCODE_GO_API_KEY).then((admin) =>
      admin.create(fakeApiKey("opencode_go", "ok")),
    );
  });
  afterEach(async () => {
    if (goKeyId !== null) await (await secretAdmin(env.HOSTED_OPENCODE_GO_API_KEY)).delete(goKeyId);
    goKeyId = null;
  });

  it(
    "Go 正常：Run 记 Go、按 DeepSeek flash 影子价扣额度；出站打中转地址，带 Sigla-Bot UA 与线程哈希 session 头（同线程同值）",
    { timeout: 40_000 },
    async () => {
      const bot = await createBot();
      const probe = `go-relay-${crypto.randomUUID()}`;
      expect((await chat(bot, `[probe:${probe}] hello`)).done).toMatchObject({
        outcome: "completed",
      });
      const run = await latestRun(bot);
      expect(run).toMatchObject({ status: "succeeded", modelAccess: "hosted", ...GO_FLASH });
      // 平台的 Go 订阅不是用户的套餐：Run 不记占套餐额度（否则 Run 详情给免费档显示「占套餐额度约 $x」）
      expect(run.planAllowanceUsd).toBeNull();
      // 影子价：Run 的花费 = 用量 × DeepSeek flash 价，额度桶扣的就是这个数
      const cost = expectPricedRun(run);
      expect(safeBN(cost).gt(0)).toBe(true);
      expect(await allowanceUsedUsd()).toBe(cost);

      // 平台熔断只计按量实付：Go 是固定订阅，影子价扣用户额度、不进 hosted_spend（SIG-35 review #2）
      const spend = await watchHostedSpend();
      try {
        await chat(bot, `[probe:${probe}] again`);
        expect(spend.costs).toEqual([]);
      } finally {
        spend.restore();
      }
      const requests = (await probed(probe)).filter((request) => request.withTools);
      expect(requests).toHaveLength(2);
      const relay = new URL(FAKE_HOSTED_OPENCODE_GO_BASE_URL);
      for (const request of requests) {
        expect(request).toMatchObject({
          provider: "opencode_go",
          model: "deepseek-v4.1-flash",
          host: relay.hostname,
          path: `${relay.pathname}/chat/completions`,
          userAgent: "Sigla-Bot/1.0.0",
        });
      }
      // 线程 = bot：session 头 = sha256("sigla-bot:<线程 id>")，两次调用同值（不是每次一次性的随机值）
      const session = await sha256Hex(`sigla-bot:${bot}`);
      expect(requests.map((request) => request.opencodeSession)).toEqual([session, session]);
    },
  );

  it(
    "中转 502：同一次调用切 DeepSeek 直连，Run 记直连、按直连价扣额度，记 hosted_model_failover",
    { timeout: 40_000 },
    async () => {
      const warn = vi.spyOn(console, "warn");
      try {
        const bot = await createBot();
        const spend = await watchHostedSpend();
        onTestFinished(() => spend.restore());
        const probe = `go-relay-502-${crypto.randomUUID()}`;
        const { done, streamed } = await chat(
          bot,
          `[probe:${probe}] [badgateway:deepseek-v4.1-flash] hello`,
        );
        expect(done).toMatchObject({ outcome: "completed" });
        expect(streamed).toContain("hello");
        const run = await latestRun(bot);
        expect(run).toMatchObject({ status: "succeeded", modelAccess: "hosted", ...FLASH });
        const cost = expectPricedRun(run);
        expect(await allowanceUsedUsd()).toBe(cost);
        // 直连是按量实付：照记 hosted_spend
        expect(spend.costs).toEqual([cost]);
        const hosts = new Set((await probed(probe)).map((request) => request.host));
        expect(hosts).toEqual(
          new Set([new URL(FAKE_HOSTED_OPENCODE_GO_BASE_URL).hostname, "api.deepseek.com"]),
        );
        expect(failoverEvents(warn)).toContainEqual({
          event: "hosted_model_failover",
          fromCandidate: 0,
          code: "upstream_error",
        });
      } finally {
        warn.mockRestore();
      }
    },
  );

  // Go 特有失败（SIG-39，ADR-0312 Decision 4）：额度用完 / key 失效 / 连不上中转都在同一次调用里切直连，切换事件带归一错误码
  //（中转 502 见上一条）
  it.each([
    ["额度用完 429", "plan_limit_reached", "[reject:429:deepseek-v4.1-flash]"],
    ["额度用完 402", "plan_limit_reached", "[reject:402:deepseek-v4.1-flash]"],
    ["key 失效 401", "invalid_key", "[reject:401:deepseek-v4.1-flash]"],
    ["连不上中转", "upstream_error", "[unreachable:deepseek-v4.1-flash]"],
  ])(
    "%s：同一次调用切 DeepSeek 直连，Run 记直连，hosted_model_failover 带 %s",
    { timeout: 40_000 },
    async (_label, code, marker) => {
      const warn = vi.spyOn(console, "warn");
      try {
        const bot = await createBot();
        const probe = `go-failover-${crypto.randomUUID()}`;
        const { done, streamed } = await chat(bot, `[probe:${probe}] ${marker} hello`);
        expect(done).toMatchObject({ outcome: "completed" });
        expect(streamed).toContain("hello");
        expect(await latestRun(bot)).toMatchObject({
          status: "succeeded",
          modelAccess: "hosted",
          ...FLASH,
        });
        expect(failoverEvents(warn)).toContainEqual({
          event: "hosted_model_failover",
          fromCandidate: 0,
          code,
        });
      } finally {
        warn.mockRestore();
      }
    },
  );

  it(
    "Go 已吐出内容后报错 → 不切直连（半截回答不拼续写），Run 以 model_error 收尾",
    { timeout: 40_000 },
    async () => {
      const warn = vi.spyOn(console, "warn");
      try {
        const bot = await createBot();
        const probe = `go-cutoff-${crypto.randomUUID()}`;
        const { done } = await chat(bot, `[probe:${probe}] [cutoff:deepseek-v4.1-flash] hello`);
        expect(done).toMatchObject({ outcome: "error" });
        expect(await latestRun(bot)).toMatchObject({
          status: "failed",
          failureReason: "model_error",
          ...GO_FLASH,
        });
        const hosts = new Set((await probed(probe)).map((request) => request.host));
        expect(hosts).toEqual(new Set([new URL(FAKE_HOSTED_OPENCODE_GO_BASE_URL).hostname]));
        expect(failoverEvents(warn)).toEqual([]);
      } finally {
        warn.mockRestore();
      }
    },
  );

  it(
    "Go key 失效且直连也失败 → 照旧交给 Run 收尾：model_error，不归成用户的 invalid_key",
    { timeout: 40_000 },
    async () => {
      const bot = await createBot();
      const { done } = await chat(
        bot,
        "[reject:401:deepseek-v4.1-flash] [reject:401:deepseek-flash] hello",
      );
      expect(done).toMatchObject({ outcome: "error" });
      expect(await latestRun(bot)).toMatchObject({
        status: "failed",
        failureReason: "model_error",
      });
      const me = await (await call("/me")).json<{ owner: Record<string, unknown> }>();
      expect(me.owner).toMatchObject({ keyFailures: null, modelAccess: "hosted" });
    },
  );

  it(
    "BYOK 的 OpenCode Go 不受影响：打目录官方地址、不扣平台额度、Run 不带影子价",
    { timeout: 40_000 },
    async () => {
      const saved = await call("/credentials", {
        method: "POST",
        body: { provider: "opencode_go", apiKey: fakeApiKey("opencode_go", "ok") },
      });
      expect(saved.status).toBe(201);
      const { credential } = await saved.json<{ credential: { id: string } }>();
      // 槽换成与托管同一个模型：验的是「同一模型 BYOK 不读影子价」
      const flash = { credentialId: credential.id, modelId: "deepseek-v4.1-flash" };
      const slot = await call("/model-slots", {
        method: "PUT",
        body: { chat: flash, check: flash },
      });
      expect(slot.status).toBe(200);
      const bot = await createBot();
      const probe = `go-byok-${crypto.randomUUID()}`;
      expect((await chat(bot, `[probe:${probe}] hello`)).done).toMatchObject({
        outcome: "completed",
      });
      const run = await latestRun(bot);
      expect(run).toMatchObject({ modelAccess: "byok", ...GO_FLASH, costEstimateUsd: null });
      expect(run.planAllowanceUsd).toMatch(/^\d+(\.\d+)?$/);
      expect(await allowanceUsedUsd()).toBe("0");
      const hosts = (await probed(probe)).map((request) => request.host);
      expect(hosts.length).toBeGreaterThan(0);
      expect(new Set(hosts)).toEqual(new Set(["opencode.ai"]));
    },
  );

  it("中转 token 读不到 → Go 候选跳过，同一次调用由 DeepSeek 直连接下", async () => {
    await (await secretAdmin(env.HOSTED_OPENCODE_GO_API_KEY)).delete(goKeyId!);
    goKeyId = null;
    const bot = await createBot();
    expect((await chat(bot, "hello")).done).toMatchObject({ outcome: "completed" });
    expect(await latestRun(bot)).toMatchObject({ status: "succeeded", ...FLASH });
  });

  it("KV 把 Go 的无价套餐模型配成候选 → 该格回落代码缺省（不出现不扣账的免费调用）", async () => {
    await setRoutes({ v: 1, chat: [{ provider: "opencode_go", modelId: "deepseek-v4-pro" }] });
    const bot = await createBot();
    await chat(bot, "hello");
    const run = await latestRun(bot);
    expect(run).toMatchObject(GO_FLASH);
    expectPricedRun(run);
  });
});

describe("context_overflow（SIGLA-2006，ADR-0242 §6）", () => {
  it("首选溢出 → 不切换备选、不重试，Run 以 model_error 失败，标记已记；anchor 记实际回报的候选", async () => {
    await setRoutes({ v: 1, chat: [PRO, FLASH] });
    const bot = await createBot();
    // 先让备选接下一轮：anchor 应记备选（实际回报的候选），不是首选
    expect((await chat(bot, "[down:deepseek-v4-pro] hi")).done).toMatchObject({
      outcome: "completed",
    });
    const anchored = await budgetRow(bot);
    expect(anchored).toMatchObject({
      anchor_provider: "deepseek",
      anchor_model_id: "deepseek-flash",
      overflow_at: null,
    });

    const probe = `hosted-overflow-${crypto.randomUUID()}`;
    const failed = await chat(bot, `[probe:${probe}] [overflow] hi`);
    expect(failed.done).toMatchObject({ outcome: "error" });
    const requests = await readProbedRequests(probe);
    await fetch(`${FAKE_PROBE_ORIGIN}/requests?probe=${probe}`, { method: "DELETE" });
    // 只打了首选一次：没有换到 deepseek-flash，也没有重试
    expect(requests.map((request) => request.model)).toEqual(["deepseek-v4-pro"]);
    expect(await latestRun(bot)).toMatchObject({
      status: "failed",
      failureReason: "model_error",
      ...PRO,
    });
    const after = await budgetRow(bot);
    expect(after!["overflow_at"]).toEqual(expect.any(String));
    expect(after!["anchor_prompt_tokens"]).toBe(anchored!["anchor_prompt_tokens"]);
    expect(after!["anchor_model_id"]).toBe("deepseek-flash");
  });
});

describe("KV hostedModels：非法 fail-closed 用缺省，合法下一次调用即生效", () => {
  it("白名单外的候选 → 用代码缺省 deepseek-flash；改成合法表 → 下一条消息就走新首选", async () => {
    await setRoutes({ v: 1, chat: [{ provider: "deepseek", modelId: "gpt-9" }] });
    const bot = await createBot();
    await chat(bot, "first");
    expect(await latestRun(bot)).toMatchObject(FLASH);

    await setRoutes({ v: 1, chat: [PRO] });
    await chat(bot, "second");
    expect(await latestRun(bot)).toMatchObject(PRO);
  });
});

describe("托管 wire 不暴露模型", () => {
  it("托管 Run：运行详情 / 线程帧 / 用量里都不含 provider 名与模型 id；库里照常落", async () => {
    const bot = await createBot();
    const { frames } = await chat(bot, "hello");
    const threadWire = JSON.stringify(frames) + (await threadSnapshot(bot));
    expect(threadWire).toContain("durationMs");
    for (const leaked of ["deepseek", "flash", "opencode"])
      expect(threadWire).not.toContain(leaked);
    const today = new Date().toISOString().slice(0, 10);
    const usage = await call(`/usage?from=${today}&to=${today}`);
    expect(usage.status).toBe(200);
    const usageWire = await usage.text();
    expect(usageWire).toContain(bot);
    for (const leaked of ["deepseek", "flash", "opencode"]) expect(usageWire).not.toContain(leaked);
    const response = await call(`/bots/${bot}/runs`);
    expect(response.status).toBe(200);
    const text = await response.text();
    const { runs } = JSON.parse(text) as { runs: Record<string, unknown>[] };
    expect(runs[0]).toMatchObject({ provider: null, modelId: null });
    for (const leaked of ["deepseek", "flash", "opencode"]) expect(text).not.toContain(leaked);
    expect(await latestRun(bot)).toMatchObject(FLASH);
  });

  it("托管 Run：运行详情与线程摘要不含美元花费；库里照常记账", async () => {
    const bot = await createBot();
    const { frames } = await chat(bot, "hello");
    const { runs } = await (
      await call(`/bots/${bot}/runs`)
    ).json<{ runs: Record<string, unknown>[] }>();
    expect(runs[0]).toMatchObject({ costEstimateUsd: null });
    expect(costsOnThreadWire(JSON.stringify(frames) + (await threadSnapshot(bot)))).toEqual([
      "null",
    ]);
    expectPricedRun(await latestRun(bot));
  });

  it("BYOK 不变：运行详情照常带 provider / modelId", async () => {
    const saved = await call("/credentials", {
      method: "POST",
      body: {
        provider: "deepseek",
        apiKey: fakeApiKey("deepseek", "ok"),
      },
    });
    expect(saved.status).toBe(201);
    const bot = await createBot();
    await chat(bot, "hello");
    const { runs } = await (
      await call(`/bots/${bot}/runs`)
    ).json<{
      runs: Record<string, unknown>[];
    }>();
    expect(runs[0]).toMatchObject({ provider: "deepseek", modelId: "deepseek-v4-pro" });
    // BYOK 照常带美元花费（SIGLA-2030）：运行详情按价目表精确、线程摘要是十进制数
    expectPricedRun(runs[0] as unknown as Parameters<typeof expectPricedRun>[0]);
    const { frames } = await chat(bot, "again");
    const wireCosts = costsOnThreadWire(JSON.stringify(frames));
    expect(wireCosts.length).toBeGreaterThan(0);
    for (const value of wireCosts) expect(value).toMatch(/^\d+\.\d+$/);
  });

  it("切到 BYOK 后，之前的托管 Run 仍不露模型（按 Run 自己记的接入方式判）", async () => {
    const bot = await createBot();
    await chat(bot, "hosted turn");
    await call("/credentials", {
      method: "POST",
      body: {
        provider: "deepseek",
        apiKey: fakeApiKey("deepseek", "ok"),
      },
    });
    const { runs } = await (
      await call(`/bots/${bot}/runs`)
    ).json<{
      runs: Record<string, unknown>[];
    }>();
    expect(runs.at(-1)).toMatchObject({ provider: null, modelId: null });
  });
});

describe("按权益路由：付费档走高档候选", () => {
  it("会话带 hosted_premium_model → 聊天走 premium 首选 deepseek-v4-pro，当日额度按权益 $2", async () => {
    await fakeServer().setEntitlement(OWNER.userId, PREMIUM);
    const bot = await createBot();
    await chat(bot, "hello");
    expect(await latestRun(bot)).toMatchObject(PRO);
    const amount = await runInDurableObject(
      ownerStub(),
      (_i, state) =>
        state.storage.sql
          .exec<{ amount_usd: string }>(
            "SELECT amount_usd FROM bot_allowance_buckets WHERE kind = 'daily'",
          )
          .one().amount_usd,
    );
    expect(amount).toBe("2");
  });

  it("没带过权益的所有者按 free：standard 档（没配 Go 中转 token 时 Go 候选跳过）deepseek-flash", async () => {
    const bot = await createBot();
    await chat(bot, "hello");
    expect(await latestRun(bot)).toMatchObject(FLASH);
  });

  it("Routine 没有会话：用 DO 缓存的权益快照走 premium 的 routine 路由", async () => {
    await fakeServer().setEntitlement(OWNER.userId, PREMIUM);
    const created = await call("/bots/from-template", {
      method: "POST",
      body: { templateKey: "morning_brief", timeZone: "UTC" },
    });
    expect(created.status).toBe(201);
    const { routine } = await created.json<{ routine: { routineId: string } }>();
    // 之后的会话不再带权益（server 读失败）：快照保留，不打回 free。
    await fakeServer().setEntitlement(OWNER.userId, null);
    await call("/bots");
    await fastForward(routine.routineId);
    expect(await settledRoutineRun(routine.routineId)).toMatchObject({
      source: "routine",
      status: "succeeded",
      ...PRO,
    });
  });

  it("日内升级：当日桶已按 free 建好，带付费权益的下一次调用把当日桶调高到权益值", async () => {
    const bot = await createBot();
    await chat(bot, "free turn");
    await fakeServer().setEntitlement(OWNER.userId, PREMIUM);
    await chat(bot, "paid turn");
    const amount = await runInDurableObject(
      ownerStub(),
      (_i, state) =>
        state.storage.sql
          .exec<{ amount_usd: string }>(
            "SELECT amount_usd FROM bot_allowance_buckets WHERE kind = 'daily'",
          )
          .one().amount_usd,
    );
    expect(amount).toBe("2");
    expect(await latestRun(bot)).toMatchObject(PRO);
  });
});

describe("模型身份口径（system prompt）", () => {
  it("托管：被问到模型时答「Sigla 托管的第三方模型」、不点名；BYOK：答用户自己接的模型", async () => {
    const bot = await createBot();
    const hosted = await chat(bot, "[system]");
    expect(hosted.streamed).toContain("third-party AI model hosted by Sigla");
    expect(hosted.streamed).toContain("Do not name or guess a specific model or provider");

    await call("/credentials", {
      method: "POST",
      body: {
        provider: "deepseek",
        apiKey: fakeApiKey("deepseek", "ok"),
      },
    });
    const byok = await chat(bot, "[system]");
    expect(byok.streamed).toContain("the AI model the user connected with their own API key");
    expect(byok.streamed).not.toContain("hosted by Sigla");
  });
});
