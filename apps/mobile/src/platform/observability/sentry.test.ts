// mobile 壳 × 真 Sentry RN SDK 接线（ADR-0317 §3 机检第二层）：假 transport 初始化真 `@sentry/react-native`
// （原生模块 `enableNative: false`），三层 ErrorBoundary 共用的 `reportBoundaryError` 上报带金丝雀的错误，
// 断言出境 envelope 不含金丝雀。
import { afterAll, describe, expect, it, vi } from "vitest";

// 必须最先：把 RN 运行时替身塞进 require 缓存，再让真 SDK 被 import（见替身文件头）。
import "../../../__mocks__/sentry-react-native-runtime";

import { CRITICAL_SPANS, traceCriticalPath, VERDICT_OK } from "@sigla/observability";
import { flushSentry } from "@sigla/observability/react-native";
import {
  CANARIES,
  createRecordingTransport,
  envelopeItems,
  findErrorEvent,
  leakedCanaries,
} from "@sigla/observability/testing";

import { reportBoundaryError } from "../errors/reportBoundaryError";
import { bindSentryUser, initMobileSentry, mobileSentryIdentity } from "./sentry";

// vitest.setup.ts 默认把该门换成空实现；本测试要走真 SDK。
vi.unmock("@sigla/observability/react-native");
vi.mock(
  "react-native",
  async () => (await import("../../../__mocks__/sentry-react-native-runtime")).reactNativeStub,
);
vi.mock("expo-application", () => ({ nativeApplicationVersion: "1.0.0", nativeBuildVersion: "8" }));

const DSN = "https://publickey@o0.ingest.us.sentry.io/1";
const recording = createRecordingTransport();

afterAll(() => {
  vi.restoreAllMocks();
});

describe("mobileSentryIdentity", () => {
  it("release = sigla-mobile@版本+构建号，dist = 构建号；无原生构建号记 local", () => {
    expect(mobileSentryIdentity("1.0.0", "8")).toEqual({
      release: "sigla-mobile@1.0.0+8",
      dist: "8",
    });
    expect(mobileSentryIdentity(null, null)).toEqual({
      release: "sigla-mobile@0.0.0+local",
      dist: undefined,
    });
  });
});

describe("initMobileSentry", () => {
  it("DSN 未设：不初始化，打一条 telemetry_disabled", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    expect(initMobileSentry({ dsn: undefined, isDev: false })).toBe(false);
    expect(info).toHaveBeenCalledWith(
      JSON.stringify({ event: "telemetry_disabled", runtime: "mobile" }),
    );
    expect(recording.envelopes).toEqual([]);
  });

  it("真 SDK + 假 transport：boundary 上报带金丝雀的错误，envelope 不含金丝雀、用户 id 是哈希", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(
      initMobileSentry({
        dsn: DSN,
        isDev: false,
        // 两份 `@sentry/core` 的 transport 类型不互通（见 observability/reactNative.ts 头注），运行时形状一致。
        transport: recording.transport as never,
        enableNative: false,
      }),
    ).toBe(true);
    bindSentryUser({
      snapshot: () => ({ userId: "user-canary-id" }),
      subscribe: () => () => undefined,
    });

    reportBoundaryError("screen:trade")(
      new Error(
        `render failed ${CANARIES.masterAddress} ${CANARIES.agentPrivateKey} ${CANARIES.signature} ` +
          `${CANARIES.email} ${CANARIES.bearer} ${CANARIES.queryUrl}`,
      ),
      { componentStack: `at Trade ${CANARIES.chatBody}` },
    );
    await flushSentry();

    const event = findErrorEvent(recording.envelopes, "render failed") as
      | {
          user?: { id?: string };
          environment?: string;
          release?: string;
          tags?: Record<string, string>;
        }
      | undefined;
    expect(event).toBeDefined();
    expect(event?.release).toBe("sigla-mobile@1.0.0+8");
    expect(event?.tags).toMatchObject({ runtime: "mobile", kind: "screen:trade" });
    expect(event?.user?.id).toMatch(/^[0-9a-f]{16}$/);
    const serialized = recording.envelopes.join("\n");
    expect(leakedCanaries(serialized)).toEqual([]);
    expect(serialized).not.toContain("user-canary-id");
  });

  it("span 走 static 生命周期：以 transaction 出境（经 beforeSendTransaction 白名单脱敏），不走流式 item（SIG-45 review #11）", async () => {
    // client 已由上面的用例初始化（同一 isolate 单 client）
    const before = recording.envelopes.length;
    await traceCriticalPath(CRITICAL_SPANS.orderSubmit, {}, async () => "ok", {
      onResult: () => VERDICT_OK,
      onError: () => VERDICT_OK,
    });
    await flushSentry();

    const fresh = recording.envelopes.slice(before);
    const types = fresh.flatMap((envelope) =>
      envelopeItems(envelope).items.map((item) => (item as { type?: string }).type),
    );
    expect(types).toContain("transaction");
    expect(types).not.toContain("span");
    expect(fresh.join("\n")).toContain("trade.order.submit");
  });
});
