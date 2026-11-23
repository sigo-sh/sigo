/**
 * Sentry 接线 × 真 workerd（ADR-0317 §3 / §4，SIG-56）：假 transport 初始化**真** `@sentry/cloudflare`。
 *
 * - HTTP 入口：带 `sentry-trace` 的请求 → sessionGate 调 `SERVER.verifySession` → 替身收到的 carrier 与入口同一 trace；
 * - 未接住的异常：500 体 = `{ error, requestId }`，envelope 不含金丝雀，requestId = envelope trace id；
 * - 命名 RPC 入口（server → bot 的 `SessionRevokeRpc`）：方法 span 接续调用方 carrier。
 */
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import type { TraceCarrier } from "@sigla/observability";
import {
  CANARIES,
  createRecordingTransport,
  findErrorEvent,
  findSpan,
  leakedCanaries,
} from "@sigla/observability/testing";

import { createBotApp } from "../app";
import type { Env } from "../bindings";
import { sessionGate } from "../routes/session";
import { SessionRevokeRpc } from "../routes/sessionRevokeRpc";
import { observeBot, observeBotEntrypoint } from "./observability";

const DSN = "https://publickey@o0.ingest.sentry.io/1";
const TRACE_ID = "0af7651916cd43dd8448eb211c80319c";
/** 调用方 span id：被调方的方法 span 挂在它下面（同一棵树）。 */
const CALLER_SPAN = "b7ad6b7169203331";
const CARRIER: TraceCarrier = {
  sentryTrace: `${TRACE_ID}-${CALLER_SPAN}-1`,
  baggage: `sentry-trace_id=${TRACE_ID},sentry-sampled=true`,
};
/** 集成测共享预热的专用所有者（tests/fakeServer.js）：只读会话，不建别的状态。 */
const WARMUP = { token: "i".repeat(43), userId: "0f0f0f0f-0f0f-40f0-80f0-0f0f0f0f0f0f" };

/** 整个文件共用一个：`@sentry/cloudflare` 每个 isolate 只建一个 client，首个 transport 被后续调用沿用。 */
const recording = createRecordingTransport();

const traced = { ...(env as unknown as Env), SENTRY_DSN: DSN };

const fakeServer = () =>
  (env as unknown as { SERVER: unknown }).SERVER as {
    lastTraceOf(method: string): Promise<TraceCarrier | null>;
  };

function worker(label: string) {
  const app = createBotApp();
  app.get("/__test/session", sessionGate, (c) => c.json({ ok: true }));
  // `label` 进错误消息：共用 transport 时区分各用例的事件，也避开 SDK Dedupe 丢「同消息同栈」的连续事件。
  app.all("/__test/throw", () => {
    throw new Error(
      `boom(${label}) for ${CANARIES.masterAddress} key ${CANARIES.agentPrivateKey} sig ${CANARIES.signature} ` +
        `mail ${CANARIES.email} ${CANARIES.bearer} ${CANARIES.queryUrl}`,
    );
  });
  return observeBot({ fetch: app.fetch }, recording.transport);
}

async function send(
  path: string,
  headers: Record<string, string>,
  label: string,
  bindings: Env = traced,
): Promise<Response> {
  const ctx = createExecutionContext();
  const request = new Request(`https://bot.testnet.sigla.pro${path}?token=canary-query-secret`, {
    method: path === "/__test/throw" ? "POST" : "GET",
    headers,
    ...(path === "/__test/throw" && {
      body: JSON.stringify({ chat: CANARIES.chatBody, order: CANARIES.orderPayload }),
    }),
  });
  const response = await worker(label).fetch!(request as never, bindings, ctx as never);
  await waitOnExecutionContext(ctx);
  return response as Response;
}

describe("apps/bot × Sentry 接线", () => {
  it("带 sentry-trace 的 HTTP 请求 → SERVER.verifySession 收到同一 trace 的 carrier；X-Request-Id = 入口 trace id", async () => {
    const response = await send(
      "/__test/session",
      {
        Authorization: `Bearer ${WARMUP.token}`,
        "sentry-trace": CARRIER.sentryTrace,
        baggage: CARRIER.baggage,
      },
      "session",
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("X-Request-Id")).toBe(TRACE_ID);
    const carrier = await fakeServer().lastTraceOf("verifySession");
    expect(carrier?.sentryTrace.startsWith(`${TRACE_ID}-`)).toBe(true);
    // span id 是 bot 入口 span 的，不是调用方的：server 侧 span 挂在 bot 入口下面
    expect(carrier?.sentryTrace).not.toBe(CARRIER.sentryTrace);
  });

  it("抛带金丝雀的错误：500 体 = { error, requestId }，envelope 不含金丝雀，requestId = envelope trace id", async () => {
    const response = await send(
      "/__test/throw",
      { authorization: CANARIES.bearer, "content-type": "application/json" },
      "500",
    );

    expect(response.status).toBe(500);
    const body = await response.json<{ error: string; requestId: string }>();
    expect(Object.keys(body).sort()).toEqual(["error", "requestId"]);
    expect(body.error).toBe("INTERNAL_ERROR");
    expect(body.requestId).toMatch(/^[a-f0-9]{32}$/);
    expect(response.headers.get("X-Request-Id")).toBe(body.requestId);

    const event = findErrorEvent(recording.envelopes, "boom(500)");
    expect(event).toBeDefined();
    expect(leakedCanaries(recording.envelopes.join("\n"))).toEqual([]);
    expect(event?.contexts?.trace?.trace_id).toBe(body.requestId);
  });

  it("DSN 未设：不初始化 SDK（该次错误零事件出境），X-Request-Id 仍接续入站 trace", async () => {
    const response = await send(
      "/__test/throw",
      { "sentry-trace": CARRIER.sentryTrace },
      "no-dsn",
      env as unknown as Env,
    );

    expect(response.status).toBe(500);
    expect(response.headers.get("X-Request-Id")).toBe(TRACE_ID);
    expect(findErrorEvent(recording.envelopes, "boom(no-dsn)")).toBeUndefined();
  });

  it("server → bot SessionRevokeRpc.closeSessions：方法 span 的 trace id = 调用方 carrier 的", async () => {
    const Rpc = observeBotEntrypoint(SessionRevokeRpc, recording.transport);
    const ctx = createExecutionContext();
    await new Rpc(ctx, traced).closeSessions({ userId: WARMUP.userId, sessionIds: [] }, CARRIER);
    await waitOnExecutionContext(ctx);

    expect(findSpan(recording.envelopes, "SessionRevokeRpc.closeSessions")).toMatchObject({
      trace_id: TRACE_ID,
      parent_span_id: CALLER_SPAN,
    });
  });
});
