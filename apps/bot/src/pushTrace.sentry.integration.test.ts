/**
 * 所有者 DO 的 Sentry 包裹 × trace 贯穿（SIG-56，`sentry` 项目：Worker 与 DO 都配了 DSN）。
 *
 * - Worker → BotOwner：配了 DSN 的入口经 `BOT_OWNER` stub 调 DO 的 RPC，DO 方法 span 接续入口的 trace（Agent 包裹 + SDK 往 DO 带 trace）；
 * - BotOwner → Queue → 消费者：Routine 命中（alarm 经 Sentry 包裹开 trace）投的推送，消费者收到的信封 `trace` 就是 DO 里 Sentry
 *   记录的那条 trace（server 侧消费 span 接续信封 trace 由 apps/server 的 observability 集成测证）。
 *
 * 文件里第一次初始化 Sentry 的必须是记录 transport：本项目不挂共享预热，且第一例先走一次带记录 transport 的入口。
 */
import {
  createExecutionContext,
  runDurableObjectAlarm,
  runInDurableObject,
  waitOnExecutionContext,
} from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";

import { type Run } from "@sigla/bot/server";
import { fakeApiKey } from "@sigla/model-access/testing";
import type { BotPushIntent } from "@sigla/notifications/contract";
import type { TraceCarrier } from "@sigla/observability";
import { createRecordingTransport, envelopeItems, findSpan } from "@sigla/observability/testing";

import { installKek } from "../tests/testing/ownerKit";
import type { Env } from "./bindings";
import type { BotOwner } from "./owner/BotOwner";
import { createOwnerStores } from "./owner/ownerStores";
import { CHECK_TICK_CALLBACK } from "./owner/routineAlarms";
import { observeBot } from "./platform/observability";

const TRACE_ID = "4bf92f3577b34da6a3ce929d0e0e4736";
const CALLER_SPAN = "00f067aa0ba902b7";
const CARRIER: TraceCarrier = {
  sentryTrace: `${TRACE_ID}-${CALLER_SPAN}-1`,
  baggage: `sentry-trace_id=${TRACE_ID},sentry-sampled=true`,
};
/** tests/fakeServer.js 的会话（`sentry` 项目自成一套 miniflare 存储，不与 integration 项目共用 DO）。 */
const ALICE = { token: "a".repeat(43), userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" };
const OWNER = ALICE.userId;

/** 预录夹具里 manual 账户保证金率 = 0.05：阈值 0.05 = 当下已成立（同 push.integration.test.ts）。 */
const HOLDING = {
  type: "condition",
  v: 1,
  intervalMin: 5,
  conditions: [{ kind: "margin_ratio", v: 1, threshold: "0.05" }],
};

const recording = createRecordingTransport();

function ownerStub() {
  return env.BOT_OWNER.getByName(OWNER) as unknown as DurableObjectStub<BotOwner>;
}

function call(path: string, init: { method?: string; body?: unknown } = {}) {
  return exports.default.fetch(
    new Request(`https://bot.testnet.sigla.pro/v1${path}`, {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bearer ${ALICE.token}`,
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    }),
  );
}

/** 快进时钟：把这一档的节拍 job 拨到「刚到期」、跑一次 alarm（同 push.integration.test.ts）。 */
async function fastForwardTick(intervalMin: number): Promise<void> {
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
}

function runsOfRoutine(routineId: string): Promise<Run[]> {
  return runInDurableObject(ownerStub(), (_i, state) =>
    createOwnerStores(state.storage).runs.listByRoutine(routineId, 50),
  );
}

/** 记录 transport 里出现过的全部 trace id（span v2 item）。 */
function recordedTraceIds(): string[] {
  return recording.envelopes.flatMap((envelope) =>
    envelopeItems(envelope).items.flatMap((item) => {
      const spans = (item as { items?: unknown }).items;
      return Array.isArray(spans)
        ? spans.map((span) => (span as { trace_id: string }).trace_id)
        : [];
    }),
  );
}

const fakeServer = () =>
  env.SERVER as unknown as {
    pushedIntents(): Promise<BotPushIntent[]>;
    pushedTraces(): Promise<(TraceCarrier | null)[]>;
  };

describe("BotOwner × Sentry 包裹（SIG-56）", () => {
  it("Worker → BotOwner RPC：DO 方法 span 接续入口请求的 trace", async () => {
    const worker = observeBot(
      {
        fetch: async (_request: Request, bindings: Env, _ctx: ExecutionContext) => {
          await bindings.BOT_OWNER.getByName(OWNER).owner().closeSessions([]);
          return new Response("ok");
        },
      },
      recording.transport,
    );
    const ctx = createExecutionContext();
    const response = await worker.fetch(
      new Request("https://bot.testnet.sigla.pro/__test/owner", {
        headers: { "sentry-trace": CARRIER.sentryTrace, baggage: CARRIER.baggage },
      }),
      env as unknown as Env,
      ctx,
    );
    await waitOnExecutionContext(ctx);

    expect(response.status).toBe(200);
    await vi.waitFor(() => {
      // 门面上的操作级 span（SIG-51）接续入口的 trace
      expect(findSpan(recording.envelopes, "owner.closeSessions")?.trace_id).toBe(TRACE_ID);
    });
  });

  it("Routine 命中推送（BotOwner 的 alarm，Sentry 包裹开 trace）：消费者收到的信封 trace = DO 里记录的那条 trace", async () => {
    await installKek();
    await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: false }));
    expect(
      (
        await call("/credentials", {
          method: "POST",
          body: { provider: "deepseek", apiKey: fakeApiKey("deepseek", "ok") },
        })
      ).status,
    ).toBe(201);
    const created = await call("/bots", { method: "POST", body: { name: "Watcher" } });
    const { botId } = (await created.json<{ bot: { botId: string } }>()).bot;
    const routine = await call(`/bots/${botId}/routines`, {
      method: "POST",
      body: { name: "Margin", task: "explain", trigger: HOLDING, modelSlot: "check" },
    });
    const { routineId } = (await routine.json<{ routine: { routineId: string } }>()).routine;

    await fastForwardTick(5); // 基线
    await fastForwardTick(5); // 命中：alarm 里跑 Routine、投推送 outbox
    const runId = await vi.waitFor(
      async () => {
        const [run] = await runsOfRoutine(routineId);
        if (!run || run.status === "running") throw new Error("run not settled");
        return run.runId;
      },
      { timeout: 30_000, interval: 100 },
    );
    const trace = await vi.waitFor(
      async () => {
        const [intents, traces] = await Promise.all([
          fakeServer().pushedIntents(),
          fakeServer().pushedTraces(),
        ]);
        const index = intents.findIndex((pushed) => pushed.intentId === `${runId}:0`);
        if (index < 0) throw new Error("push not delivered yet");
        return traces[index];
      },
      { timeout: 30_000, interval: 100 },
    );

    // 信封带着 DO 投递时的 trace，且这条 trace 就是 Sentry 在 DO 里记下的（alarm / Routine 的 span 同一个 trace id）
    const traceId = /^([0-9a-f]{32})-/.exec(trace?.sentryTrace ?? "")?.[1];
    expect(traceId).toMatch(/^[0-9a-f]{32}$/);
    await vi.waitFor(() => {
      expect(recordedTraceIds()).toContain(traceId);
    });
  });
});
