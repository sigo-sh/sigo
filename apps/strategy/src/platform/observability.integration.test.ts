/**
 * Sentry 接线 × 真 workerd（ADR-0317 §3 / §4，SIG-56）：假 transport 初始化**真** `@sentry/cloudflare`。
 *
 * - strategy → execution：带 `sentry-trace` 的入口请求里经实盘写端口适配器调 `EXECUTION.request`，execution 替身收到同一 trace 的 carrier；
 * - 未接住的异常：500 体 = `{ error, requestId }`，envelope 不含金丝雀，requestId = envelope trace id；
 * - bot → strategy 的命名入口 `StrategyRpc`：方法 span 接续调用方 carrier。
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

import { createStrategyApp } from "../app";
import type { Env } from "../bindings";
import { StrategyRpc } from "../routes/strategyRpc";
import { createExecutionLiveTradingGateway } from "./liveTradingGateway";
import { observeStrategy, observeStrategyEntrypoint } from "./observability";
import { executionRpc } from "./rpcClients";

const DSN = "https://publickey@o0.ingest.sentry.io/1";
const TRACE_ID = "0af7651916cd43dd8448eb211c80319c";
/** 调用方 span id：被调方的方法 span 挂在它下面（同一棵树）。 */
const CALLER_SPAN = "b7ad6b7169203331";
const CARRIER: TraceCarrier = {
  sentryTrace: `${TRACE_ID}-${CALLER_SPAN}-1`,
  baggage: `sentry-trace_id=${TRACE_ID},sentry-sampled=true`,
};
const OWNER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

/** 整个文件共用一个：`@sentry/cloudflare` 每个 isolate 只建一个 client，首个 transport 被后续调用沿用。 */
const recording = createRecordingTransport();

const traced = { ...(env as unknown as Env), SENTRY_DSN: DSN };

const fakeExecution = () =>
  (env as unknown as { EXECUTION: unknown }).EXECUTION as {
    lastTraceOf(method: string): Promise<TraceCarrier | null>;
  };

function worker(label: string) {
  const app = createStrategyApp();
  app.post("/__test/submit", async (c) =>
    c.json(
      await createExecutionLiveTradingGateway(executionRpc(c.env)).submit(OWNER, {
        deploymentId: "00000000-0000-4000-8000-000000000001",
        key: { barOpenTime: 1, seq: 0 },
      } as never),
    ),
  );
  // `label` 进错误消息：共用 transport 时区分各用例的事件，也避开 SDK Dedupe 丢「同消息同栈」的连续事件。
  app.post("/__test/throw", () => {
    throw new Error(
      `boom(${label}) for ${CANARIES.masterAddress} key ${CANARIES.agentPrivateKey} sig ${CANARIES.signature} ` +
        `mail ${CANARIES.email} ${CANARIES.bearer} ${CANARIES.queryUrl}`,
    );
  });
  return observeStrategy({ fetch: app.fetch }, recording.transport);
}

async function send(path: string, headers: Record<string, string>, label: string) {
  const ctx = createExecutionContext();
  const request = new Request(
    `https://strategy.testnet.sigla.pro${path}?token=canary-query-secret`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({ script: CANARIES.chatBody, order: CANARIES.orderPayload }),
    },
  );
  const response = await worker(label).fetch!(request as never, traced, ctx as never);
  await waitOnExecutionContext(ctx);
  return response as Response;
}

describe("apps/strategy × Sentry 接线", () => {
  it("strategy → execution：入口带 sentry-trace，实盘写适配器调 EXECUTION.request 带出同一 trace 的 carrier", async () => {
    const response = await send(
      "/__test/submit",
      { "sentry-trace": CARRIER.sentryTrace, baggage: CARRIER.baggage },
      "submit",
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("X-Request-Id")).toBe(TRACE_ID);
    const carrier = await fakeExecution().lastTraceOf("request");
    expect(carrier?.sentryTrace.startsWith(`${TRACE_ID}-`)).toBe(true);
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
    expect(response.headers.get("X-Request-Id")).toBe(body.requestId);

    const event = findErrorEvent(recording.envelopes, "boom(500)");
    expect(event).toBeDefined();
    expect(leakedCanaries(recording.envelopes.join("\n"))).toEqual([]);
    expect(event?.contexts?.trace?.trace_id).toBe(body.requestId);
  });

  it("bot → strategy StrategyRpc：方法 span 的 trace id = 调用方 carrier 的，挂在调用方 span 下", async () => {
    const Rpc = observeStrategyEntrypoint(StrategyRpc, recording.transport);
    const ctx = createExecutionContext();
    await new Rpc(ctx, traced).guide({}, CARRIER);
    await waitOnExecutionContext(ctx);

    expect(findSpan(recording.envelopes, "StrategyRpc.guide")).toMatchObject({
      trace_id: TRACE_ID,
      parent_span_id: CALLER_SPAN,
    });
  });
});
