import type { TracesSamplerSamplingContext } from "@sentry/core";
import { describe, expect, it } from "vitest";

import { CANARIES, leakedCanaries } from "./canaries";
import { buildSentryOptions, sentryRelease } from "./sentryOptions";

const identity = {
  dsn: "https://k@o1.ingest.sentry.io/1",
  environment: "mainnet",
  release: "r",
} as const;

function samplingContext(name: string): TracesSamplerSamplingContext {
  return { name, attributes: {}, inheritOrSampleWith: (fallback) => fallback };
}

describe("buildSentryOptions", () => {
  it("SDK 采集开关全关、打 runtime tag、三个出境钩子都走白名单脱敏", () => {
    const options = buildSentryOptions("web", identity);

    expect(options.dataCollection).toMatchObject({
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
    });
    expect(options.initialScope.tags.runtime).toBe("web");
    const event = options.beforeSend({
      type: undefined,
      message: CANARIES.email,
      extra: { order: CANARIES.orderPayload },
    });
    expect(leakedCanaries(JSON.stringify(event))).toEqual([]);
    expect(
      options.beforeBreadcrumb({ category: "console", message: CANARIES.chatBody }),
    ).toBeNull();
    const transaction = options.beforeSendTransaction({
      type: "transaction",
      transaction: `/portfolio/${CANARIES.masterAddress}`,
    });
    expect(leakedCanaries(JSON.stringify(transaction))).toEqual([]);
  });

  it("采样：关键路径根 span 恒 1.0；其余 mainnet 0.1、testnet 1.0", () => {
    const mainnet = buildSentryOptions("server", identity).tracesSampler;
    const testnet = buildSentryOptions("server", {
      ...identity,
      environment: "testnet",
    }).tracesSampler;

    expect(mainnet(samplingContext("trade.order.submit"))).toBe(1);
    expect(mainnet(samplingContext("bot.approval.settle"))).toBe(1);
    expect(mainnet(samplingContext("GET /api/ping/v1"))).toBe(0.1);
    expect(testnet(samplingContext("GET /api/ping/v1"))).toBe(1);
  });

  it("release 形如 sigla-<runtime>@<版本>+<构建>", () => {
    expect(sentryRelease("server", "1.0.0", "abc123")).toBe("sigla-server@1.0.0+abc123");
  });
});
