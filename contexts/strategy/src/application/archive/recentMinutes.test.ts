import { describe, expect, it } from "vitest";

import { weightShares } from "../../domain/archive/throttle";
import { createCollectorHarness } from "./__fixtures__/collectorHarness";
import {
  MINUTE_FEED_WEIGHT_PER_MINUTE,
  serveRecentMinutes,
  type MinuteFeedEntry,
} from "./recentMinutes";

// 采集 DO 给 1m / 5m 部署的近期 1m（SIG-206）：production 只读连续 1m 缓冲、不打 HL；staging 按需拉 HL，计入盘中同一本权重账，
// 自己最多用一份，给盘中检查留余量。HL 是预录替身（缺省每分钟一根 85000 的 1m），时钟手拨。

const M1 = 60_000;
const H1 = 60 * M1;
const OCT_31 = Date.UTC(2026, 9, 31);

function feed(harness: ReturnType<typeof createCollectorHarness>, archiveMinutes: boolean) {
  const cache = new Map<string, MinuteFeedEntry>();
  const inflight = new Map<string, Promise<unknown>>();
  return (coin: string, from: number) =>
    serveRecentMinutes(
      {
        archiveMinutes,
        buffer: harness.minuteBuffer,
        hl: harness.hl,
        collectorState: harness.state,
        shares: weightShares(archiveMinutes ? "collector" : "reader", false),
        cache,
        inflight,
        now: () => harness.now,
      },
      coin,
      from,
    );
}

describe("production：只读连续 1m 缓冲", () => {
  it("给出 `from` 起已收盘的原生 1m（之后封存进归档的同一份），不打 HL", async () => {
    const harness = createCollectorHarness({ start: OCT_31 + H1 + 30 * M1 + 5_000 });
    harness.setMinuteMarkets(["BTC"]);
    await harness.minuteTick();
    const requests = harness.fake.requests.length;
    const rows = await feed(harness, true)("BTC", OCT_31 + H1);
    expect(rows.map((row) => row.time)).toEqual(
      Array.from({ length: 30 }, (_, index) => OCT_31 + H1 + index * M1),
    );
    expect(rows[0]).toMatchObject({ close: "85000", n: 1 });
    expect(harness.fake.requests).toHaveLength(requests);
    expect(harness.state.spendsSince(0).filter((spend) => spend.source === "minuteFeed")).toEqual(
      [],
    );
  });
});

describe("staging：按需拉 HL，同币一分钟一次，自己的一份用满就不拉", () => {
  it("第一次拉 `from` 起到刚收盘的；同一分钟再问走缓存；下一分钟只拉新的一根", async () => {
    const start = OCT_31 + H1 + 10 * M1 + 10_000;
    const harness = createCollectorHarness({ start });
    const ask = feed(harness, false);
    const first = await ask("BTC", OCT_31 + H1);
    expect(first.map((row) => row.time).at(-1)).toBe(OCT_31 + H1 + 9 * M1);
    expect(first).toHaveLength(10);
    expect(await ask("BTC", OCT_31 + H1 + 5 * M1)).toHaveLength(5);
    expect(harness.fake.requests).toHaveLength(1);
    expect(harness.state.spendsSince(0)).toEqual([{ at: start, source: "minuteFeed", weight: 20 }]);

    harness.at(start + M1);
    expect((await ask("BTC", OCT_31 + H1)).at(-1)?.time).toBe(OCT_31 + H1 + 10 * M1);
    expect(harness.fake.requests).toHaveLength(2);
  });

  it(`每分钟最多 ${MINUTE_FEED_WEIGHT_PER_MINUTE}（约 2 个币）：第 3 个币这次不拉、给缓存里有的，记一条事件；盘中检查还剩余量`, async () => {
    const start = OCT_31 + H1 + 10 * M1 + 10_000;
    const harness = createCollectorHarness({ start });
    const ask = feed(harness, false);
    for (const coin of ["BTC", "ETH"]) {
      expect(await ask(coin, OCT_31 + H1 + 9 * M1)).toHaveLength(1);
    }
    expect(await ask("XTEN", OCT_31 + H1 + 9 * M1)).toEqual([]);
    expect(await ask("XTEN", OCT_31 + H1 + 9 * M1)).toEqual([]);
    expect(harness.fake.requests).toHaveLength(2);
    const throttled = harness.state
      .recentEvents(10)
      .filter((event) => event.kind === "minute_feed_throttled");
    expect(throttled).toEqual([
      expect.objectContaining({ coin: "XTEN", interval: "1m", at: start }),
    ]);
    const spent = harness.state.spendsSince(0).reduce((sum, spend) => sum + spend.weight, 0);
    expect(weightShares("reader", true).total - spent).toBeGreaterThanOrEqual(18);

    // 窗口滑过去了就接着拉
    harness.at(start + M1);
    expect(await ask("XTEN", OCT_31 + H1 + 9 * M1)).toHaveLength(2);
  });

  it("同一个币同一分钟并发来问（4 个所有者问 BTC）：只拉一次 HL、记 20 权重，四个都拿到同一份", async () => {
    const start = OCT_31 + H1 + 10 * M1 + 10_000;
    const harness = createCollectorHarness({ start });
    const ask = feed(harness, false);
    const answers = await Promise.all([1, 2, 3, 4].map(() => ask("BTC", OCT_31 + H1 + 5 * M1)));
    expect(harness.fake.requests).toHaveLength(1);
    expect(harness.state.spendsSince(0)).toEqual([{ at: start, source: "minuteFeed", weight: 20 }]);
    for (const rows of answers)
      expect(rows.map((row) => row.time)).toEqual(answers[0]!.map((row) => row.time));
    expect(answers[0]).toHaveLength(5);
  });
});
