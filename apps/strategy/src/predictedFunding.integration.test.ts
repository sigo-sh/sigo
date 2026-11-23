import { env, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Env } from "./bindings";
import { ArchiveCollector } from "./collector/ArchiveCollector";

// 走采集 DO 的 alarm、真 SQLite 和本地 R2。HL /info 由 workers 池的出站替身接住。
const collector = () => env.ARCHIVE_COLLECTOR.getByName("mainnet");
const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;

async function alarmAt(at: number): Promise<void> {
  vi.setSystemTime(at);
  await runInDurableObject(collector(), (_instance, state) => state.storage.setAlarm(at + HOUR_MS));
  expect(await runDurableObjectAlarm(collector())).toBe(true);
}

afterEach(() => vi.useRealTimers());

describe("ArchiveCollector 的预测资金费率", () => {
  it("同一个 alarm 链逐分钟取样，在 UTC 整点后只创建已封存的按币分块", async () => {
    const hour = Math.ceil(Date.now() / HOUR_MS) * HOUR_MS + HOUR_MS;
    const start = hour + 58 * MINUTE_MS + 2_000;
    const iso = new Date(hour).toISOString();
    const suffix = `${iso.slice(0, 10)}/${iso.slice(11, 13)}.json`;
    const key = `predicted-fundings/BTC/${suffix}`;
    const xtenKey = `predicted-fundings/XTEN/${suffix}`;
    vi.useFakeTimers({ toFake: ["Date"] });

    await alarmAt(start);
    await alarmAt(start + MINUTE_MS);
    expect(await env.MARKET_ARCHIVE.get(key)).toBeNull();

    // 模拟上次已写入、DO 未收到确认。重试不能覆盖同名对象或其元数据。
    const xtenVenues = [["HlPerp", { fundingRate: "0.0001", nextFundingTime: 1793491200000 }]];
    await env.MARKET_ARCHIVE.put(
      xtenKey,
      JSON.stringify({
        v: 1,
        coin: "XTEN",
        hour,
        revision: 1,
        samples: [
          [start, xtenVenues],
          [start + MINUTE_MS, xtenVenues],
        ],
      }),
      { customMetadata: { marker: "original" } },
    );

    await alarmAt(hour + HOUR_MS + 2_000);
    const chunk = await env.MARKET_ARCHIVE.get(key);
    expect(await chunk?.json()).toEqual({
      v: 1,
      coin: "BTC",
      hour,
      revision: 1,
      samples: [
        [start, expect.arrayContaining([["BybitPerp", null]])],
        [start + MINUTE_MS, expect.arrayContaining([["BybitPerp", null]])],
      ],
    });
    expect((await env.MARKET_ARCHIVE.list({ prefix: "predicted-fundings/" })).objects).toHaveLength(
      2,
    );
  });

  it("reader 的 alarm 继续读生产归档，不取样或创建预测费率分块", async () => {
    const hour = Math.ceil(Date.now() / HOUR_MS) * HOUR_MS + 3 * HOUR_MS;
    const iso = new Date(hour).toISOString();
    const key = `predicted-fundings/BTC/${iso.slice(0, 10)}/${iso.slice(11, 13)}.json`;
    vi.useFakeTimers({ toFake: ["Date"] });
    const reader = env.ARCHIVE_COLLECTOR.getByName("reader-test");
    const readerEnv = { ...(env as unknown as Env), ARCHIVE_ROLE: "reader" };
    await runInDurableObject(reader, async (_instance, state) => {
      const instance = new ArchiveCollector(state, readerEnv);
      vi.setSystemTime(hour + 58 * MINUTE_MS + 2_000);
      await instance.alarm();
      expect(await state.storage.getAlarm()).toBeNull();
      vi.setSystemTime(hour + HOUR_MS + 2_000);
      await instance.alarm();
    });
    expect(await env.MARKET_ARCHIVE.get(key)).toBeNull();
  });
});
