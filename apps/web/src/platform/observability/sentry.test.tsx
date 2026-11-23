// web 壳 × 真 Sentry SDK 接线（ADR-0317 §3 机检第二层）：假 transport 初始化真 `@sentry/react`，
// 根 ErrorBoundary 的 onError 上报一个带金丝雀的渲染错误，断言出境 envelope 不含金丝雀。
import { ErrorBoundary } from "react-error-boundary";
import { render } from "@testing-library/react";
import { afterAll, describe, expect, it, vi } from "vitest";

import { CRITICAL_SPANS, traceCriticalPath, VERDICT_OK } from "@sigla/observability";
import { flushSentry, reportBoundaryError } from "@sigla/observability/browser";
import {
  CANARIES,
  createRecordingTransport,
  emitRawSpan,
  envelopeItems,
  findErrorEvent,
  leakedCanaries,
} from "@sigla/observability/testing";

import { bindSentryUser, initWebSentry } from "./sentry";

const DSN = "https://publickey@o0.ingest.us.sentry.io/1";
const FIRST_PARTY = [
  "https://api.testnet.sigla.pro",
  "https://bot.testnet.sigla.pro",
  "https://strategy.testnet.sigla.pro",
];

function Boom(): never {
  throw new Error(
    `render failed ${CANARIES.masterAddress} ${CANARIES.agentPrivateKey} ${CANARIES.signature} ` +
      `${CANARIES.email} ${CANARIES.bearer} ${CANARIES.queryUrl}`,
  );
}

const recording = createRecordingTransport();

afterAll(() => {
  vi.restoreAllMocks();
});

describe("initWebSentry", () => {
  it("DSN 未设：不初始化 SDK，打一条 telemetry_disabled", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);

    expect(
      initWebSentry({
        dsn: undefined,
        network: "testnet",
        isDev: false,
        isDesktopShell: false,
        firstPartyOrigins: FIRST_PARTY,
        transport: recording.transport,
      }),
    ).toBe(false);
    expect(info).toHaveBeenCalledWith(
      JSON.stringify({ event: "telemetry_disabled", runtime: "web" }),
    );
    expect(recording.envelopes).toEqual([]);
  });

  it("真 SDK + 假 transport：ErrorBoundary 上报带金丝雀的错误，envelope 不含金丝雀、用户 id 是哈希", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(
      initWebSentry({
        dsn: DSN,
        network: "testnet",
        isDev: false,
        isDesktopShell: false,
        firstPartyOrigins: FIRST_PARTY,
        transport: recording.transport,
      }),
    ).toBe(true);
    bindSentryUser({
      snapshot: () => ({ userId: "user-canary-id" }),
      subscribe: () => () => undefined,
    });

    render(
      <ErrorBoundary fallback={null} onError={reportBoundaryError}>
        <Boom />
      </ErrorBoundary>,
    );
    await flushSentry(2000);

    const event = findErrorEvent(recording.envelopes, "render failed") as
      { user?: { id?: string }; environment?: string } | undefined;
    expect(event).toBeDefined();
    expect(event?.environment).toBe("testnet");
    expect(event?.user?.id).toMatch(/^[0-9a-f]{16}$/);
    const serialized = recording.envelopes.join("\n");
    expect(leakedCanaries(serialized)).toEqual([]);
    expect(serialized).not.toContain("user-canary-id");
  });

  it("桌面壳渲染层同路径初始化，事件打 runtime=desktop 标签（sigla-desktop / SIG-58）", async () => {
    expect(
      initWebSentry({
        dsn: DSN,
        network: "testnet",
        isDev: false,
        isDesktopShell: true,
        firstPartyOrigins: FIRST_PARTY,
        transport: recording.transport,
      }),
    ).toBe(true);

    reportBoundaryError(new Error(`desktop renderer failed ${CANARIES.agentPrivateKey}`));
    await flushSentry(2000);

    const event = findErrorEvent(recording.envelopes, "desktop renderer failed") as
      { tags?: Record<string, string> } | undefined;
    expect(event?.tags?.["runtime"]).toBe("desktop");
    expect(leakedCanaries(recording.envelopes.join("\n"))).toEqual([]);
  });
});

// 关键路径 span（SIG-60）：真 SDK 下系统失败的 span 带 internal_error + failure_kind 出境，业务属性被白名单丢掉。
describe("关键路径 span × 真 SDK", () => {
  it("trade.order.submit 失败：envelope 里有该 span、状态 error、failure_kind=timeout，不含金丝雀", async () => {
    expect(
      initWebSentry({
        dsn: DSN,
        network: "testnet",
        isDev: false,
        isDesktopShell: false,
        firstPartyOrigins: FIRST_PARTY,
        transport: recording.transport,
      }),
    ).toBe(true);
    const before = recording.envelopes.length;

    await expect(
      traceCriticalPath(
        CRITICAL_SPANS.orderSubmit,
        {},
        () => Promise.reject(new Error(`timed out ${CANARIES.masterAddress}`)),
        {
          onResult: () => VERDICT_OK,
          onError: () => ({ kind: "system", failure: "timeout" }),
        },
      ),
    ).rejects.toThrow("timed out");
    await flushSentry(2000);

    const sent = recording.envelopes.slice(before).join("\n");
    expect(sent).toContain("trade.order.submit");
    expect(sent).toContain('"failure_kind"');
    expect(sent).toContain("timeout");
    expect(sent).toMatch(/internal_error|"status":"error"/);
    expect(leakedCanaries(sent)).toEqual([]);
  });

  it("流式 span 的属性带金丝雀：span 以流式 item 出境、envelope 不含金丝雀（SIG-45 review #11）", async () => {
    // client 已由上面的用例初始化（同一 isolate 单 client）
    const before = recording.envelopes.length;
    emitRawSpan("canary.raw", {
      "user.email": CANARIES.email,
      "http.url": CANARIES.queryUrl,
      wallet: CANARIES.masterAddress,
      order: CANARIES.orderPayload,
    });
    await flushSentry(2000);

    const fresh = recording.envelopes.slice(before);
    const sent = fresh.join("\n");
    expect(sent).toContain("canary.raw");
    expect(leakedCanaries(sent)).toEqual([]);
    // v11 默认流式：span 以 `span` item 出境（走 beforeSendSpan，而非 beforeSendTransaction）
    const types = fresh.flatMap((envelope) =>
      envelopeItems(envelope).items.map((item) => (item as { type?: string }).type),
    );
    expect(types).not.toContain("transaction");
  });
});
