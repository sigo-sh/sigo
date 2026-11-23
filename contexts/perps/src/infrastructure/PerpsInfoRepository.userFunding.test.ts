import type { InfoClient } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import { PerpsInfoRepository } from "./PerpsInfoRepository";

const HOUR_MS = 60 * 60 * 1000;
const WINDOW_MS = 7 * 24 * HOUR_MS;
const NOW = 1_800_000_000_000;
const ADDR = "0x768484f7e2ebb675c57838366c02ae99ba2a9b08";

interface WireFunding {
  readonly time: number;
  readonly delta: { coin: string; usdc: string; szi: string; fundingRate: string };
}

function wire(time: number, coin: string): WireFunding {
  return { time, delta: { coin, usdc: "-0.1", szi: "1", fundingRate: "0.00001" } };
}

/** 按 HL 语义模拟 `userFunding`：[startTime, endTime] 闭区间、升序、单次至多 500 条。 */
function fakeUserFunding(source: readonly WireFunding[]) {
  return vi.fn(({ startTime, endTime }: { startTime: number; endTime?: number }) =>
    Promise.resolve(
      source
        .filter((row) => row.time >= startTime && row.time <= (endTime ?? Infinity))
        .slice(0, 500),
    ),
  );
}

/** 7 天窗口内每个整点 `coinCount` 个币各一条结算。 */
function hourlySettlements(coinCount: number): WireFunding[] {
  const rows: WireFunding[] = [];
  const firstHour = Math.ceil((NOW - WINDOW_MS) / HOUR_MS) * HOUR_MS;
  for (let time = firstHour; time <= NOW; time += HOUR_MS) {
    for (let i = 0; i < coinCount; i += 1) rows.push(wire(time, `C${String(i)}`));
  }
  return rows;
}

function repositoryWith(userFunding: ReturnType<typeof fakeUserFunding>) {
  return new PerpsInfoRepository({ userFunding } as unknown as InfoClient);
}

describe("PerpsInfoRepository.getUserFunding", () => {
  it("窗口不满一页：只发一次 [now-7d, now] 请求，原样投影", async () => {
    const source = hourlySettlements(1);
    const userFunding = fakeUserFunding(source);

    const rows = await repositoryWith(userFunding).getUserFunding(ADDR, NOW);

    expect(userFunding).toHaveBeenCalledTimes(1);
    expect(userFunding).toHaveBeenCalledWith({
      user: ADDR,
      startTime: NOW - WINDOW_MS,
      endTime: NOW,
    });
    expect(rows).toHaveLength(source.length);
    expect(rows[0]).toEqual({
      time: source[0]!.time,
      coin: "C0",
      usdc: "-0.1",
      szi: "1",
      fundingRate: "0.00001",
    });
  });

  it("窗口满页：拿到的是最近的记录（最新一条 = 最近整点），而不是窗口开头最旧的一页", async () => {
    const source = hourlySettlements(20);
    const latest = source.at(-1)!.time;

    const rows = await repositoryWith(fakeUserFunding(source)).getUserFunding(ADDR, NOW);

    expect(rows.length).toBeGreaterThanOrEqual(500);
    expect(Math.max(...rows.map((r) => r.time))).toBe(latest);
    // 凑够一页即停：不会把整个 7 天都读下来
    expect(rows.length).toBeLessThan(source.length);
  });

  it("满页结果按 time+coin 去重，且升序返回", async () => {
    const rows = await repositoryWith(fakeUserFunding(hourlySettlements(20))).getUserFunding(
      ADDR,
      NOW,
    );

    const keys = rows.map((r) => `${String(r.time)}-${r.coin}`);
    expect(new Set(keys).size).toBe(keys.length);
    const times = rows.map((r) => r.time);
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });

  it("页尾同一整点被 500 条上限切开的那批不丢（从末条时间本身续读）", async () => {
    // 每小时 300 个币：任一满页窗口第 500 条都落在某整点中间
    const source = hourlySettlements(300);
    const userFunding = fakeUserFunding(source);

    const rows = await repositoryWith(userFunding).getUserFunding(ADDR, NOW);

    const byTime = new Map<number, Set<string>>();
    for (const r of rows) byTime.set(r.time, (byTime.get(r.time) ?? new Set()).add(r.coin));
    for (const coins of byTime.values()) expect(coins.size).toBe(300);
  });
});

describe("PerpsInfoRepository.getUserFundingAll", () => {
  it("正向按 500 条/段读到账户首条之后的全部：跨段续读不丢不重，空尾段终止", async () => {
    // 每小时 300 个币 × 7 天：远超一页，且页尾总被切在某整点中间
    const source = hourlySettlements(300);
    const userFunding = fakeUserFunding(source);

    const rows = await repositoryWith(userFunding).getUserFundingAll(ADDR, NOW);

    expect(rows).toHaveLength(source.length);
    const keys = rows.map((r) => `${String(r.time)}-${r.coin}`);
    expect(new Set(keys).size).toBe(keys.length);
    const times = rows.map((r) => r.time);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    // 每次请求都从 0 或上段末条时间起，单段 ≤500
    const starts = userFunding.mock.calls.map(([arg]) => arg.startTime);
    expect(starts[0]).toBe(0);
    expect(starts.slice(1).every((t) => t > 0)).toBe(true);
  });

  it("读到 7 天以前的记录（不被窗口截断）", async () => {
    const old = wire(NOW - 40 * 24 * HOUR_MS, "BNB");
    const rows = await repositoryWith(
      fakeUserFunding([old, ...hourlySettlements(1)]),
    ).getUserFundingAll(ADDR, NOW);

    expect(rows[0]).toMatchObject({ coin: "BNB", time: old.time });
  });

  it("不满一页：一次请求即止", async () => {
    const userFunding = fakeUserFunding(hourlySettlements(1));

    await repositoryWith(userFunding).getUserFundingAll(ADDR, NOW);

    expect(userFunding).toHaveBeenCalledTimes(1);
  });
});
