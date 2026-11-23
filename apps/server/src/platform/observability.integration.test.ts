/**
 * Sentry 接线 × 真 workerd（ADR-0317 §3 机检第二层）：假 transport 初始化**真** `@sentry/cloudflare`，
 * 打一个抛带金丝雀错误的路由，断言出境 envelope 不含金丝雀、500 体的 `requestId` 就是 envelope 的 trace id；
 * 入站带 `sentry-trace` 头时 `X-Request-Id` 接续调用方的 trace。DSN 缺失时不初始化 SDK。
 *
 * SIG-56：跨 Worker RPC 与 Queue 的 trace 贯穿——`SessionRpc` 方法 span 接续调用方 carrier；server → bot 的 `closeSessions`
 * 带出入口的 trace；推送消费逐条接续信封 `trace`，第 5 次失败起上报一条不带正文的事件。同一 isolate 只有一个 client，故都在本文件。
 */
import {
  applyD1Migrations,
  createExecutionContext,
  env,
  waitOnExecutionContext,
} from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";

import type { TraceCarrier } from "@sigla/observability";
import {
  CANARIES,
  createRecordingTransport,
  emitRawSpan,
  envelopeItems,
  findErrorEvent,
  findSpan,
  leakedCanaries,
} from "@sigla/observability/testing";

import { createServerApp } from "../app";
import type { Env } from "../bindings";
import { consumeNotificationBatch } from "../routes/notifications/consumer";
import {
  botIntent,
  outboxEnvelope,
  runtime,
  type Account,
} from "../routes/notifications/testing/pushTestKit";
import { SessionRpc } from "../routes/users/sessionRpc";
import { sessionsEnded } from "../routes/users/sessions/sessionsEnded";
import { observeServer, observeServerEntrypoint } from "./observability";

const DSN = "https://publickey@o0.ingest.sentry.io/1";
const TRACE_ID = "0af7651916cd43dd8448eb211c80319c";
/** 调用方 span id：被调方的 span 挂在它下面（同一棵树）。 */
const CALLER_SPAN = "b7ad6b7169203331";
const CARRIER: TraceCarrier = {
  sentryTrace: `${TRACE_ID}-${CALLER_SPAN}-1`,
  baggage: `sentry-trace_id=${TRACE_ID},sentry-sampled=true`,
};

/** 整个文件共用一个：`@sentry/cloudflare` 每个 isolate 只建一个 client，首个 transport 被后续调用沿用。 */
const recording = createRecordingTransport();

/**
 * `label` 进错误消息：既让各用例的事件可区分（共用一个 transport），也避开 SDK Dedupe 集成
 * 丢弃「与上一条同消息同栈」事件的行为。
 */
function throwingWorker(label: string) {
  const app = createServerApp();
  app.all("/__test/throw", () => {
    throw new Error(
      `boom(${label}) for ${CANARIES.masterAddress} key ${CANARIES.agentPrivateKey} sig ${CANARIES.signature} ` +
        `mail ${CANARIES.email} ${CANARIES.bearer} ${CANARIES.queryUrl}`,
    );
  });
  return observeServer({ fetch: app.fetch }, recording.transport);
}

async function send(
  worker: ReturnType<typeof throwingWorker>,
  bindings: Env,
  headers: Record<string, string> = {},
): Promise<Response> {
  const ctx = createExecutionContext();
  const request = new Request("https://api.test/__test/throw?token=canary-query-secret", {
    method: "POST",
    headers: { authorization: CANARIES.bearer, "content-type": "application/json", ...headers },
    body: JSON.stringify({
      order: CANARIES.orderPayload,
      chat: CANARIES.chatBody,
      email: CANARIES.email,
    }),
  });
  const response = await worker.fetch!(request as never, bindings, ctx as never);
  await waitOnExecutionContext(ctx);
  return response as Response;
}

describe("apps/server × Sentry 接线", () => {
  it("抛带金丝雀的错误：500 体 = { error: internal, requestId }，envelope 不含金丝雀，requestId = envelope trace id", async () => {
    const response = await send(throwingWorker("500"), {
      ...(env as Env),
      SENTRY_DSN: DSN,
    });

    expect(response.status).toBe(500);
    const body = await response.json<{ error: string; requestId: string }>();
    expect(Object.keys(body).sort()).toEqual(["error", "requestId"]);
    expect(body.error).toBe("internal");
    expect(body.requestId).toMatch(/^[a-f0-9]{32}$/);
    expect(response.headers.get("X-Request-Id")).toBe(body.requestId);

    const event = findErrorEvent(recording.envelopes, "boom(500)");
    expect(event).toBeDefined();
    expect(leakedCanaries(recording.envelopes.join("\n"))).toEqual([]);
    expect(event?.contexts?.trace?.trace_id).toBe(body.requestId);
  });

  it("带 sentry-trace 头的请求：X-Request-Id 接续头里的 trace id", async () => {
    const response = await send(
      throwingWorker("continue"),
      { ...(env as Env), SENTRY_DSN: DSN },
      { "sentry-trace": `${TRACE_ID}-b7ad6b7169203331-1`, baggage: `sentry-trace_id=${TRACE_ID}` },
    );

    expect(response.headers.get("X-Request-Id")).toBe(TRACE_ID);
    expect(findErrorEvent(recording.envelopes, "boom(continue)")?.contexts?.trace?.trace_id).toBe(
      TRACE_ID,
    );
  });

  it("DSN 未设：不初始化 SDK（该次错误零事件出境），X-Request-Id 仍接续入站 trace", async () => {
    const response = await send(throwingWorker("no-dsn"), env as Env, {
      "sentry-trace": `${TRACE_ID}-b7ad6b7169203331-1`,
    });

    expect(response.status).toBe(500);
    expect(response.headers.get("X-Request-Id")).toBe(TRACE_ID);
    expect(findErrorEvent(recording.envelopes, "boom(no-dsn)")).toBeUndefined();
  });
});

// 关键路径 span（SIG-60）：Worker 的 span 以流式 v2 item 出境（不经 beforeSendTransaction），属性走 beforeSendSpan 白名单。
describe("apps/server × 关键路径 span", () => {
  it("/api/builder/v1/sign：trade.sign.builder 接续客户端 trace，属性只剩 sentry.* 与登记项，不含金丝雀", async () => {
    const worker = observeServer({ fetch: createServerApp().fetch }, recording.transport);
    const ctx = createExecutionContext();
    const response = (await worker.fetch!(
      new Request(`https://api.test/api/builder/v1/sign?token=canary-query-secret`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "sentry-trace": `${TRACE_ID}-${CALLER_SPAN}-1`,
          baggage: `sentry-trace_id=${TRACE_ID},sentry-sampled=true`,
        },
        body: JSON.stringify({ method: "POST", path: "/submit", body: CANARIES.orderPayload }),
      }) as never,
      { ...(env as Env), SENTRY_DSN: DSN },
      ctx as never,
    )) as Response;
    await waitOnExecutionContext(ctx);

    expect(response.status).toBeLessThan(500);
    const span = findSpan(recording.envelopes, "trade.sign.builder") as
      | (ReturnType<typeof findSpan> & {
          status?: string;
          attributes?: Record<string, unknown>;
        })
      | undefined;
    expect(span?.trace_id).toBe(TRACE_ID);
    expect(span?.status).toBe("ok");
    const keys = Object.keys(span?.attributes ?? {});
    expect(keys.length).toBeGreaterThan(0);
    expect(
      keys.filter(
        (key) => !key.startsWith("sentry.") && !["failure_kind", "outcome", "coin"].includes(key),
      ),
    ).toEqual([]);
    expect(leakedCanaries(recording.envelopes.join("\n"))).toEqual([]);
  });
});

describe("apps/server × 流式 span 脱敏（SIG-45 review #11）", () => {
  it("span 属性带金丝雀：经 beforeSendSpan 白名单，envelope 不含金丝雀、只剩 sentry.* 属性", async () => {
    const app = createServerApp();
    app.get("/__test/raw-span", (c) => {
      emitRawSpan("canary.raw", {
        "user.email": CANARIES.email,
        "http.url": CANARIES.queryUrl,
        wallet: CANARIES.masterAddress,
        order: CANARIES.orderPayload,
      });
      return c.json({ ok: true });
    });
    const before = recording.envelopes.length;
    const ctx = createExecutionContext();
    await observeServer({ fetch: app.fetch }, recording.transport).fetch!(
      new Request("https://api.test/__test/raw-span") as never,
      { ...(env as Env), SENTRY_DSN: DSN },
      ctx as never,
    );
    await waitOnExecutionContext(ctx);

    const fresh = recording.envelopes.slice(before);
    const span = findSpan(fresh, "canary.raw") as
      (ReturnType<typeof findSpan> & { attributes?: Record<string, unknown> }) | undefined;
    expect(span).toBeDefined();
    expect(Object.keys(span?.attributes ?? {}).filter((key) => !key.startsWith("sentry."))).toEqual(
      [],
    );
    expect(leakedCanaries(fresh.join("\n"))).toEqual([]);
  });
});

describe("apps/server × 关键路径 span 强制采样（SIG-45 review #2）", () => {
  it("入站 trace 已判不采样（sampled=0）：trade.sign.builder 仍出境且接在调用方 trace 上", async () => {
    const traceId = "1bf7651916cd43dd8448eb211c80319d";
    const before = recording.envelopes.length;
    const worker = observeServer({ fetch: createServerApp().fetch }, recording.transport);
    const ctx = createExecutionContext();
    const response = (await worker.fetch!(
      new Request("https://api.test/api/builder/v1/sign", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "sentry-trace": `${traceId}-${CALLER_SPAN}-0`,
          baggage: `sentry-trace_id=${traceId},sentry-sampled=false,sentry-sample_rate=0.1`,
        },
        body: JSON.stringify({ method: "POST", path: "/submit", body: "{}" }),
      }) as never,
      { ...(env as Env), SENTRY_DSN: DSN },
      ctx as never,
    )) as Response;
    await waitOnExecutionContext(ctx);

    expect(response.status).toBeLessThan(500);
    const fresh = recording.envelopes.slice(before);
    expect(findSpan(fresh, "trade.sign.builder")?.trace_id).toBe(traceId);
  });
});

/** apps/bot `SessionRevokeRpc` 的替身（tests/fakeBot.js）：读回最近一次推送带的 carrier。 */
const fakeBot = () =>
  (env as unknown as { BOT_SESSIONS: unknown }).BOT_SESSIONS as {
    lastTraceOf(userId: string): Promise<TraceCarrier | null>;
  };

/** Queue 批次替身：`attempts` 可拨（第几次投递）。 */
function batchOf(body: unknown, attempts: number, acks: string[]): MessageBatch<unknown> {
  return {
    queue: "sigla-push-txn-local",
    messages: [
      {
        id: "m0",
        body,
        attempts,
        timestamp: new Date(),
        ack: () => acks.push("ack"),
        retry: () => acks.push("retry"),
      },
    ],
    ackAll: () => undefined,
    retryAll: () => undefined,
  } as unknown as MessageBatch<unknown>;
}

async function consume(batch: MessageBatch<unknown>, bindings: Env): Promise<void> {
  const ctx = createExecutionContext();
  const worker = observeServer({ queue: consumeNotificationBatch }, recording.transport);
  // Worker 运行时按 `(batch, env, ctx)` 调 queue handler；SDK 的包裹靠 ctx.waitUntil flush
  const queue = worker.queue as unknown as (
    batch: MessageBatch<unknown>,
    env: Env,
    ctx: ExecutionContext,
  ) => Promise<void>;
  await queue(batch, bindings, ctx);
  await waitOnExecutionContext(ctx);
}

describe("apps/server × trace 贯穿（SIG-56）", () => {
  beforeAll(() => applyD1Migrations(env.USER_DB, env.USER_TEST_MIGRATIONS));

  it("bot → server SessionRpc.verifySession：方法 span 的 trace id = 调用方 carrier 的，挂在调用方 span 下", async () => {
    const Rpc = observeServerEntrypoint(SessionRpc, recording.transport);
    const ctx = createExecutionContext();
    await new Rpc(ctx, { ...(env as Env), SENTRY_DSN: DSN }).verifySession(
      { bearer: "x".repeat(43) },
      CARRIER,
    );
    await waitOnExecutionContext(ctx);

    expect(findSpan(recording.envelopes, "SessionRpc.verifySession")).toMatchObject({
      trace_id: TRACE_ID,
      parent_span_id: CALLER_SPAN,
    });
  });

  it("server → bot closeSessions：带 sentry-trace 的入口请求里结束会话，bot 收到同一 trace 的 carrier", async () => {
    const userId = crypto.randomUUID();
    const app = createServerApp();
    app.post("/__test/end", async (c) => {
      await sessionsEnded(c.env, userId, [crypto.randomUUID()], Date.now());
      return c.json({ ok: true });
    });
    const ctx = createExecutionContext();
    const response = await observeServer({ fetch: app.fetch }, recording.transport).fetch!(
      new Request("https://api.test/__test/end", {
        method: "POST",
        headers: { "sentry-trace": CARRIER.sentryTrace, baggage: CARRIER.baggage },
      }) as never,
      { ...(env as Env), SENTRY_DSN: DSN },
      ctx as never,
    );
    await waitOnExecutionContext(ctx);

    expect((response as Response).status).toBe(200);
    const carrier = await fakeBot().lastTraceOf(userId);
    expect(carrier?.sentryTrace.startsWith(`${TRACE_ID}-`)).toBe(true);
    expect(carrier?.sentryTrace).not.toBe(CARRIER.sentryTrace);
  });

  it("Queue：信封带 trace → 消费 span 的 trace id 不变（接在生产方 span 下）", async () => {
    const acks: string[] = [];
    await consume(batchOf({ ...outboxEnvelope({ kind: "nope" }), trace: CARRIER }, 1, acks), {
      ...runtime,
      SENTRY_DSN: DSN,
    });

    expect(acks).toEqual(["ack"]);
    expect(findSpan(recording.envelopes, "queue.sigla-push-txn-local")).toMatchObject({
      trace_id: TRACE_ID,
      parent_span_id: CALLER_SPAN,
    });
  });

  it("Queue：第 5 次消费失败上报一条 error 事件（带种类，不带意图正文金丝雀）；第 4 / 6 次不报", async () => {
    // 正文用独有的 bot 名当金丝雀：上报的事件里不能出现
    const botName = `cb${crypto.randomUUID().slice(0, 8)}`;
    const intent = botIntent({ userId: crypto.randomUUID() } as Account, {
      thread: { botId: "bot-1", botName, messageId: "msg-1" },
    });
    // 推送库「坏掉」：读种类表时抛带金丝雀的错误（消息不能出境）
    const broken: Env = {
      ...runtime,
      SENTRY_DSN: DSN,
      NOTIFICATION_DB: {
        withSession: () => {
          throw new TypeError(`db down ${CANARIES.masterAddress} ${CANARIES.email}`);
        },
      } as unknown as D1Database,
    };
    const before = recording.envelopes.length;
    const acks: string[] = [];
    await consume(batchOf({ ...outboxEnvelope(intent), trace: CARRIER }, 4, acks), broken);
    expect(
      findErrorEvent(recording.envelopes.slice(before), "push_consumer_failed"),
    ).toBeUndefined();

    await consume(batchOf({ ...outboxEnvelope(intent), trace: CARRIER }, 5, acks), broken);
    expect(acks).toEqual(["retry", "retry"]);
    const reported = recording.envelopes.slice(before);
    const event = findErrorEvent(reported, "push_consumer_failed");
    expect(event).toBeDefined();
    expect(event?.contexts?.trace?.trace_id).toBe(TRACE_ID);
    const item = reported
      .flatMap((envelope) => envelopeItems(envelope).items)
      .find((candidate) => JSON.stringify(candidate).includes("push_consumer_failed")) as {
      level?: string;
      tags?: Record<string, string>;
    };
    expect(item.level).toBe("error");
    expect(item.tags).toMatchObject({ kind: "bot", errorClass: "TypeError" });
    expect(leakedCanaries(reported.join("\n"))).toEqual([]);
    expect(reported.join("\n")).not.toContain(intent.intentId);
    expect(reported.join("\n")).not.toContain(botName);

    // 第 6 次（`max_retries: 5` 的最后一次）不再报：同一条消息只报一条
    await consume(batchOf({ ...outboxEnvelope(intent), trace: CARRIER }, 6, acks), broken);
    const events = recording.envelopes
      .slice(before)
      .flatMap((envelope) => envelopeItems(envelope).items)
      .filter((candidate) => JSON.stringify(candidate).includes("PushConsumerFailed"));
    expect(events).toHaveLength(1);
  });
});
