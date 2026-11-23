import { afterEach, describe, expect, it } from "vitest";

import { CANARIES, leakedCanaries } from "./canaries";
import {
  createSentryCriticalPathTracer,
  CRITICAL_SPANS,
  installCriticalPathTracer,
  traceCriticalPath,
  VERDICT_OK,
  type MinimalStartSpan,
  type SpanJudge,
} from "./criticalPath";
import { scrubStreamedSpan } from "./scrub";

interface RecordedFakeSpan {
  name: string;
  op: string;
  attributes: Record<string, string>;
  status?: { code: number; message?: string };
}

function fakeStartSpan(): { startSpan: MinimalStartSpan; spans: RecordedFakeSpan[] } {
  const spans: RecordedFakeSpan[] = [];
  const startSpan: MinimalStartSpan = (options, callback) => {
    const recorded: RecordedFakeSpan = {
      name: options.name,
      op: options.op,
      attributes: { ...options.attributes },
    };
    spans.push(recorded);
    return callback({
      setStatus: (status) => {
        recorded.status = status;
      },
      setAttribute: (key, value) => {
        recorded.attributes[key] = value;
      },
    });
  };
  return { startSpan, spans };
}

const judge: SpanJudge<string> = {
  onResult: (result) =>
    result === "rejected" ? { kind: "user", outcome: "hl_reject" } : VERDICT_OK,
  onError: (error) =>
    error instanceof Error && error.message === "cancel"
      ? { kind: "user", outcome: "user_rejected" }
      : { kind: "system", failure: "network" },
};

let uninstall: (() => void) | undefined;
afterEach(() => uninstall?.());

describe("traceCriticalPath", () => {
  it("未装 tracer：原样执行、原样抛出", async () => {
    await expect(
      traceCriticalPath(CRITICAL_SPANS.orderSubmit, {}, async () => "ok", judge),
    ).resolves.toBe("ok");
    await expect(
      traceCriticalPath(
        CRITICAL_SPANS.orderSubmit,
        {},
        () => Promise.reject(new Error("x")),
        judge,
      ),
    ).rejects.toThrow("x");
  });

  it("成功：status ok、无 failure_kind / outcome，op 取名字前缀、币种进属性", async () => {
    const { startSpan, spans } = fakeStartSpan();
    uninstall = installCriticalPathTracer(createSentryCriticalPathTracer(startSpan));

    await traceCriticalPath(CRITICAL_SPANS.orderSubmit, { coin: "BTC" }, async () => "ok", judge);

    expect(spans).toEqual([
      {
        name: "trade.order.submit",
        op: "trade.order",
        attributes: { coin: "BTC" },
        status: { code: 1 },
      },
    ]);
  });

  it("用户侧失败（返回值判 HL reject / 抛用户取消）：status ok + outcome，不带 failure_kind", async () => {
    const { startSpan, spans } = fakeStartSpan();
    uninstall = installCriticalPathTracer(createSentryCriticalPathTracer(startSpan));

    await traceCriticalPath(CRITICAL_SPANS.orderSubmit, {}, async () => "rejected", judge);
    await expect(
      traceCriticalPath(
        CRITICAL_SPANS.depositSubmit,
        {},
        () => Promise.reject(new Error("cancel")),
        judge,
      ),
    ).rejects.toThrow("cancel");

    expect(spans.map((span) => [span.status, span.attributes])).toEqual([
      [{ code: 1 }, { outcome: "hl_reject" }],
      [{ code: 1 }, { outcome: "user_rejected" }],
    ]);
  });

  it("系统失败：internal_error + failure_kind，原错误照抛", async () => {
    const { startSpan, spans } = fakeStartSpan();
    uninstall = installCriticalPathTracer(createSentryCriticalPathTracer(startSpan));

    await expect(
      traceCriticalPath(
        CRITICAL_SPANS.agentApprove,
        {},
        () => Promise.reject(new Error("socket hang up")),
        judge,
      ),
    ).rejects.toThrow("socket hang up");

    expect(spans[0]?.status).toEqual({ code: 2, message: "internal_error" });
    expect(spans[0]?.attributes).toEqual({ failure_kind: "network" });
  });

  it("span 以 forceTransaction 开：挂在父 span 下也重新经 tracesSampler（SIG-45 review #2）", async () => {
    const forced: (boolean | undefined)[] = [];
    const startSpan: MinimalStartSpan = (options, callback) => {
      forced.push(options.forceTransaction);
      return callback({ setStatus: () => undefined, setAttribute: () => undefined });
    };
    uninstall = installCriticalPathTracer(createSentryCriticalPathTracer(startSpan));

    await traceCriticalPath(CRITICAL_SPANS.builderSign, {}, async () => "ok", judge);
    await traceCriticalPath(CRITICAL_SPANS.approvalSettle, {}, async () => "ok", judge);

    expect(forced).toEqual([true, true]);
  });

  it("判官自己抛错：记 internal，不影响业务返回值", async () => {
    const { startSpan, spans } = fakeStartSpan();
    uninstall = installCriticalPathTracer(createSentryCriticalPathTracer(startSpan));

    const result = await traceCriticalPath(CRITICAL_SPANS.builderSign, {}, async () => "ok", {
      onResult: () => {
        throw new Error("judge bug");
      },
      onError: () => VERDICT_OK,
    });

    expect(result).toBe("ok");
    expect(spans[0]?.attributes).toEqual({ failure_kind: "internal" });
  });
});

describe("scrubStreamedSpan", () => {
  it("只留 sentry.* 与关键路径登记属性；名字遮蔽、links 丢弃", () => {
    const scrubbed = scrubStreamedSpan({
      trace_id: "a".repeat(32),
      span_id: "b".repeat(16),
      name: `GET https://api.testnet.sigla.pro/u/${CANARIES.masterAddress}?token=${CANARIES.bearer}`,
      start_timestamp: 1,
      end_timestamp: 2,
      status: "error",
      is_segment: true,
      attributes: {
        "sentry.op": "trade.order",
        "sentry.environment": "testnet",
        failure_kind: "timeout",
        outcome: "hl_reject",
        coin: "ETH",
        "http.url": CANARIES.queryUrl,
        "user.email": CANARIES.email,
        order: CANARIES.orderPayload,
      },
      links: [
        { trace_id: "c".repeat(32), span_id: "d".repeat(16), attributes: { x: CANARIES.chatBody } },
      ],
    });

    expect(scrubbed.attributes).toEqual({
      "sentry.op": "trade.order",
      "sentry.environment": "testnet",
      failure_kind: "timeout",
      outcome: "hl_reject",
      coin: "ETH",
    });
    expect(scrubbed.status).toBe("error");
    expect(scrubbed.is_segment).toBe(true);
    expect(leakedCanaries(JSON.stringify(scrubbed))).toEqual([]);
  });
});
