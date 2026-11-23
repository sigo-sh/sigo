import { env, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createChunkedArchive,
  DEFAULT_ALERT_CONFIG,
  evaluateStrategyAlerts,
} from "@sigla/strategy/server";

import type { Env } from "./bindings";
import { ArchiveCollector } from "./collector/ArchiveCollector";
import { createMainnetArchiveChannels } from "./platform/hlStream";
import { r2ChunkBucket } from "./platform/marketArchive";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const ctx = {
  openInterest: "123.456",
  markPx: "100.0",
  oraclePx: "101.0",
  premium: "-0.01",
  dayNtlVlm: "456.789",
};
const frame = { ctxs: [["", [ctx, ctx, {}, ctx]]] };

const fake = vi.hoisted(() => ({
  receive: undefined as ((raw: unknown) => void) | undefined,
}));
vi.mock("./platform/hlStream", () => ({
  createMainnetArchiveChannels: vi.fn(() => ({
    candles: {
      subscribe: () => () => undefined,
      online: () => false,
      onConnectionChange: () => () => undefined,
    },
    assetCtx: (receive: (raw: unknown) => void) => {
      fake.receive = receive;
      return () => undefined;
    },
  })),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  fake.receive = undefined;
});

async function startProductionCollector(name: string, offsetHours = 1) {
  const collector = env.ARCHIVE_COLLECTOR.getByName(name);
  const start = (Math.floor(Date.now() / HOUR_MS) + offsetHours) * HOUR_MS;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(start);
  await collector.tick(start);
  await runDurableObjectAlarm(collector);
  expect(createMainnetArchiveChannels).toHaveBeenCalledTimes(1);
  expect(fake.receive).toBeTypeOf("function");

  return { collector, start };
}

describe("ArchiveCollector assetCtx", () => {
  it("生产采集 DO 经 HL 推送和 alarm 将 60 个已结束分钟写到 R2，缺采超过 15 分钟告警", async () => {
    const { collector, start } = await startProductionCollector("mainnet");
    await runInDurableObject(collector, async (_instance, state) => {
      for (let i = 0; i < 60; i += 1) {
        vi.setSystemTime(start + i * MINUTE_MS + 15_000);
        fake.receive?.(frame);
      }
      await state.storage.setAlarm(start + HOUR_MS);
    });
    expect((await env.MARKET_ARCHIVE.list({ prefix: "asset-ctx/" })).objects).toEqual([]);

    const lastMinute = start + HOUR_MS - MINUTE_MS;
    const archive = createChunkedArchive(r2ChunkBucket(env.MARKET_ARCHIVE));
    expect(await archive.marketMinuteStart("BTC", "assetCtx")).toBeNull();
    expect(
      await collector.recentMarketMinutes("BTC", "assetCtx", lastMinute, start + HOUR_MS),
    ).toEqual([]);

    vi.setSystemTime(start + HOUR_MS);
    expect(
      await collector.recentMarketMinutes("BTC", "assetCtx", lastMinute, start + HOUR_MS),
    ).toEqual([
      { source: "assetCtx", sample: [lastMinute, "123.456", "100.0", "101.0", "-0.01", "456.789"] },
    ]);
    expect(await runDurableObjectAlarm(collector)).toBe(true);
    expect(await archive.marketMinuteStart("BTC", "assetCtx")).toBe(start);
    expect(await archive.marketMinutes("BTC", "assetCtx", new Set([lastMinute]))).toEqual({
      revision: 1,
      rows: [
        {
          source: "assetCtx",
          sample: [lastMinute, "123.456", "100.0", "101.0", "-0.01", "456.789"],
        },
      ],
    });
    expect(
      await collector.recentMarketMinutes("BTC", "assetCtx", lastMinute, start + HOUR_MS),
    ).toEqual([]);

    const key = `asset-ctx/BTC/${new Date(start).toISOString().slice(0, 13)}.json`;
    const object = await env.MARKET_ARCHIVE.get(key);
    expect(await object?.json()).toEqual({
      v: 1,
      revision: 1,
      coin: "BTC",
      hour: start,
      samples: Array.from({ length: 60 }, (_, i) => [
        start + i * MINUTE_MS,
        "123.456",
        "100.0",
        "101.0",
        "-0.01",
        "456.789",
      ]),
    });
    expect(
      (await env.MARKET_ARCHIVE.list({ prefix: "asset-ctx/" })).objects.map(({ key }) => key),
    ).toEqual(["BTC", "ETH", "XTEN"].map((coin) => key.replace("/BTC/", `/${coin}/`)));

    const at = start + HOUR_MS + 16 * MINUTE_MS;
    const alerts = (collection: Awaited<ReturnType<typeof collector.health>>) =>
      evaluateStrategyAlerts(
        {
          collection,
          evaluations: { lastHour: { total: 0, failed: 0 }, baseline: { total: 0, failed: 0 } },
          sandboxWorkersToday: 0,
        },
        DEFAULT_ALERT_CONFIG,
      );
    expect(alerts(await collector.health(at - MINUTE_MS))).not.toContainEqual(
      expect.objectContaining({ kind: "asset_ctx_stalled" }),
    );
    expect(alerts(await collector.health(at))).toContainEqual({
      kind: "asset_ctx_stalled",
      stalledMinutes: 16,
    });
  });

  it("R2 已有同键分块时保留原对象", async () => {
    const { collector, start } = await startProductionCollector("asset-ctx-conflict", 2);
    const key = `asset-ctx/BTC/${new Date(start).toISOString().slice(0, 13)}.json`;
    await env.MARKET_ARCHIVE.put(key, JSON.stringify({ revision: 1, samples: [] }));
    await runInDurableObject(collector, async (_instance, state) => {
      fake.receive?.(frame);
      await state.storage.setAlarm(start + HOUR_MS);
    });

    vi.setSystemTime(start + HOUR_MS);
    await runDurableObjectAlarm(collector);
    expect(await (await env.MARKET_ARCHIVE.get(key))?.json()).toEqual({ revision: 1, samples: [] });
  });

  it("reader 的采集 DO 被盘中检查唤醒也不订阅或写 assetCtx", async () => {
    const versions = async () =>
      (await env.MARKET_ARCHIVE.list({ prefix: "asset-ctx/" })).objects.map(({ key, version }) => [
        key,
        version,
      ]);
    const before = await versions();
    const collector = env.ARCHIVE_COLLECTOR.getByName("asset-ctx-reader");
    await runInDurableObject(collector, async (_instance, state) => {
      vi.clearAllMocks();
      const reader = new ArchiveCollector(state, {
        ...(env as unknown as Env),
        ARCHIVE_ROLE: "reader",
      });
      await reader.tick(Date.now());
      await reader.alarm();
      expect(createMainnetArchiveChannels).not.toHaveBeenCalled();
      expect(reader.health(Date.now())).toBeNull();
    });
    expect(await versions()).toEqual(before);
  });
});
