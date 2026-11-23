import { describe, expect, it } from "vitest";

import {
  secondsUntilNextUtcDay,
  webhookDedupeKeyOf,
  webhookInactiveReason,
  webhookQueueDecision,
  webhookQueuedExpired,
  webhookSignalStale,
  webhookUtcDayOf,
} from "./webhookIntake";

const SHA = "a".repeat(64);

describe("webhookDedupeKeyOf", () => {
  it("按优先级取第一个：Idempotency-Key → webhook-id → 信号 id → body 哈希", () => {
    const all = { idempotencyKey: "ik", webhookId: "wh", signalId: "sig", bodySha256: SHA };
    expect(webhookDedupeKeyOf(all)).toEqual({
      source: "idempotency_key",
      key: "ik",
      windowMs: 86_400_000,
    });
    expect(webhookDedupeKeyOf({ ...all, idempotencyKey: null })).toMatchObject({
      source: "webhook_id",
      key: "wh",
    });
    expect(webhookDedupeKeyOf({ ...all, idempotencyKey: null, webhookId: null })).toMatchObject({
      source: "signal_id",
      key: "sig",
      windowMs: 86_400_000,
    });
    expect(
      webhookDedupeKeyOf({
        idempotencyKey: null,
        webhookId: null,
        signalId: null,
        bodySha256: SHA,
      }),
    ).toEqual({ source: "body_sha256", key: SHA, windowMs: 60_000 });
  });
});

describe("webhookSignalStale", () => {
  const received = new Date("2026-11-16T12:00:00.000Z");

  it("早于收到 5 min 以内 / 晚于 60 s 以内不算过期", () => {
    expect(webhookSignalStale("2026-11-16T11:55:00.000Z", received)).toBe(false);
    expect(webhookSignalStale("2026-11-16T12:01:00.000Z", received)).toBe(false);
  });

  it("早于 > 5 min / 晚于 > 60 s 过期", () => {
    expect(webhookSignalStale("2026-11-16T11:54:59.999Z", received)).toBe(true);
    expect(webhookSignalStale("2026-11-16T12:01:00.001Z", received)).toBe(true);
  });

  it("没带 / 解析不了按降级处理，不算过期", () => {
    expect(webhookSignalStale(undefined, received)).toBe(false);
    expect(webhookSignalStale("not a time", received)).toBe(false);
  });
});

describe("webhookInactiveReason", () => {
  it("生效式原因归到四个对外 reason", () => {
    expect(webhookInactiveReason("disabled")).toBe("paused");
    expect(webhookInactiveReason("paused")).toBe("paused");
    expect(webhookInactiveReason("owner_inactive")).toBe("owner_inactive");
    expect(webhookInactiveReason("credential")).toBe("credential");
    expect(webhookInactiveReason("allowance_exhausted")).toBe("allowance");
    expect(webhookInactiveReason("routine_allowance")).toBe("allowance");
    expect(webhookInactiveReason("hosted_unavailable")).toBe("allowance");
  });
});

describe("限额与串行队列（SIGLA-2444，ADR-0305 §7）", () => {
  it("UTC 日与距下一个 UTC 0 点的秒数（向上取整、至少 1）", () => {
    const at = new Date("2026-11-16T23:59:59.500Z");
    expect(webhookUtcDayOf(at)).toBe("2026-11-16");
    expect(secondsUntilNextUtcDay(at)).toBe(1);
    expect(secondsUntilNextUtcDay(new Date("2026-11-16T00:00:00.000Z"))).toBe(86_400);
    expect(secondsUntilNextUtcDay(new Date("2026-12-31T12:00:00.000Z"))).toBe(43_200);
  });

  it("排队超过 5 min 才算过期", () => {
    const now = new Date("2026-11-16T12:00:00.000Z");
    expect(webhookQueuedExpired("2026-11-16T11:55:00.000Z", now)).toBe(false);
    expect(webhookQueuedExpired("2026-11-16T11:54:59.999Z", now)).toBe(true);
  });

  it("闲着直接接受；有 Run 在跑 / 来件待派就入队；排队数到深度即 busy", () => {
    const depth = 5;
    expect(webhookQueueDecision({ running: false, pending: 0, queued: 0, queueDepth: depth })).toBe(
      "accepted",
    );
    expect(webhookQueueDecision({ running: true, pending: 0, queued: 0, queueDepth: depth })).toBe(
      "queued",
    );
    // 刚接受、还没起 Run 的那封也占着 Routine
    expect(webhookQueueDecision({ running: false, pending: 1, queued: 0, queueDepth: depth })).toBe(
      "queued",
    );
    expect(webhookQueueDecision({ running: true, pending: 4, queued: 4, queueDepth: depth })).toBe(
      "queued",
    );
    // 1 个在跑 + 5 个排队 ⇒ 第 7 封 busy
    expect(webhookQueueDecision({ running: true, pending: 5, queued: 5, queueDepth: depth })).toBe(
      "busy",
    );
    // 深度 0 = 不排队，只在闲着时收
    expect(webhookQueueDecision({ running: true, pending: 0, queued: 0, queueDepth: 0 })).toBe(
      "busy",
    );
  });
});
