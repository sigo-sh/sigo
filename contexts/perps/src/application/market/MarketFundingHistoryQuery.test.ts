import { describe, expect, it, vi } from "vitest";

import type { MarketFundingRate } from "../../domain/entities/MarketFundingHistory";
import { MarketFundingHistoryQuery } from "./MarketFundingHistoryQuery";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const END_TIME = 100 * DAY_MS;

function rate(time: number, fundingRate: string): MarketFundingRate {
  return { coin: "ETH", time, fundingRate };
}

describe("MarketFundingHistoryQuery", () => {
  it("原样透传 signal，读取完成后已取消则不返回迟到 series", async () => {
    const controller = new AbortController();
    let resolveRead: ((rows: MarketFundingRate[]) => void) | undefined;
    const getMarketFundingHistory = vi.fn(
      () =>
        new Promise<MarketFundingRate[]>((resolve) => {
          resolveRead = resolve;
        }),
    );
    const query = new MarketFundingHistoryQuery({ getMarketFundingHistory }, () => END_TIME);
    const pending = query.load("ETH", "8h", controller.signal);
    expect(getMarketFundingHistory).toHaveBeenCalledWith(
      "ETH",
      END_TIME - 30 * DAY_MS,
      END_TIME,
      controller.signal,
    );
    controller.abort();
    resolveRead?.([rate(END_TIME, "0.1")]);
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });

  it("1h range 读取 7 天窗口，并只累计窗口内的小时费率", async () => {
    const getMarketFundingHistory = vi
      .fn()
      .mockResolvedValue([
        rate(END_TIME - 7 * DAY_MS - 1, "9"),
        rate(END_TIME - 2 * HOUR_MS, "0.1"),
        rate(END_TIME - HOUR_MS, "0.2"),
      ]);
    const query = new MarketFundingHistoryQuery({ getMarketFundingHistory }, () => END_TIME);

    const rows = await query.load("ETH", "1h");

    expect(getMarketFundingHistory).toHaveBeenCalledWith(
      "ETH",
      END_TIME - 7 * DAY_MS,
      END_TIME,
      undefined,
    );
    expect(rows.map((row) => row.fundingRate.toFixed())).toEqual(["0.1", "0.2"]);
    expect(rows.map((row) => row.cumulativeFundingRate.toFixed())).toEqual(["0.1", "0.3"]);
  });

  it("8h range 保持 30 天窗口与 8 小时聚合", async () => {
    const getMarketFundingHistory = vi
      .fn()
      .mockResolvedValue([
        rate(END_TIME - 9 * HOUR_MS, "0.1"),
        rate(END_TIME - 8 * HOUR_MS, "0.2"),
      ]);
    const query = new MarketFundingHistoryQuery({ getMarketFundingHistory }, () => END_TIME);

    const rows = await query.load("ETH", "8h");

    expect(getMarketFundingHistory).toHaveBeenCalledWith(
      "ETH",
      END_TIME - 30 * DAY_MS,
      END_TIME,
      undefined,
    );
    expect(rows.map((row) => row.fundingRate.toFixed())).toEqual(["0.1", "0.2"]);
  });

  it("1d range 读取 90 天窗口并按 UTC 日聚合", async () => {
    const getMarketFundingHistory = vi
      .fn()
      .mockResolvedValue([
        rate(END_TIME - 25 * HOUR_MS, "0.1"),
        rate(END_TIME - 24 * HOUR_MS, "0.2"),
      ]);
    const query = new MarketFundingHistoryQuery({ getMarketFundingHistory }, () => END_TIME);

    const rows = await query.load("ETH", "1d");

    expect(getMarketFundingHistory).toHaveBeenCalledWith(
      "ETH",
      END_TIME - 90 * DAY_MS,
      END_TIME,
      undefined,
    );
    expect(rows.map((row) => row.fundingRate.toFixed())).toEqual(["0.1", "0.2"]);
  });

  it("一次 load 只读取一次时钟作为稳定窗口锚点", async () => {
    const getMarketFundingHistory = vi.fn().mockResolvedValue([]);
    const clock = vi
      .fn()
      .mockReturnValueOnce(END_TIME)
      .mockReturnValueOnce(END_TIME + 1);
    const query = new MarketFundingHistoryQuery({ getMarketFundingHistory }, clock);

    await query.load("ETH", "8h");

    expect(clock).toHaveBeenCalledTimes(1);
    expect(getMarketFundingHistory).toHaveBeenCalledWith(
      "ETH",
      END_TIME - 30 * DAY_MS,
      END_TIME,
      undefined,
    );
  });

  it("保留 HL inclusive 窗口两端的费率且不累计窗口外数据", async () => {
    const startTime = END_TIME - 7 * DAY_MS;
    const getMarketFundingHistory = vi
      .fn()
      .mockResolvedValue([
        rate(startTime - 1, "9"),
        rate(startTime, "0.1"),
        rate(END_TIME, "0.2"),
        rate(END_TIME + 1, "9"),
      ]);
    const query = new MarketFundingHistoryQuery({ getMarketFundingHistory }, () => END_TIME);

    const rows = await query.load("ETH", "1h");

    expect(rows.map((row) => row.fundingRate.toFixed())).toEqual(["0.1", "0.2"]);
    expect(rows.map((row) => row.cumulativeFundingRate.toFixed())).toEqual(["0.1", "0.3"]);
  });
});
