import type { InfoClient } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import { PerpsInfoRepository } from "./PerpsInfoRepository";

const HOUR_MS = 60 * 60 * 1000;

describe("PerpsInfoRepository.getMarketFundingHistory", () => {
  it("预取消不发 SDK 请求，兼容没有 reason 的原生 signal", async () => {
    const controller = new AbortController();
    controller.abort();
    Object.defineProperty(controller.signal, "reason", { value: undefined });
    const fundingHistory = vi.fn().mockResolvedValue([]);
    const repository = new PerpsInfoRepository({ fundingHistory } as unknown as InfoClient);
    await expect(
      repository.getMarketFundingHistory("ETH", 1_000, 2_000, controller.signal),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(fundingHistory).not.toHaveBeenCalled();
  });

  it("SDK 第二参数收到原 signal，满页返回前取消则不继续分页", async () => {
    const controller = new AbortController();
    let resolvePage:
      | ((rows: { coin: string; fundingRate: string; premium: string; time: number }[]) => void)
      | undefined;
    const fundingHistory = vi.fn(
      () =>
        new Promise<{ coin: string; fundingRate: string; premium: string; time: number }[]>(
          (resolve) => {
            resolvePage = resolve;
          },
        ),
    );
    const repository = new PerpsInfoRepository({ fundingHistory } as unknown as InfoClient);
    const pending = repository.getMarketFundingHistory("ETH", 1_000, 2_000, controller.signal);
    expect(fundingHistory).toHaveBeenCalledWith(
      { coin: "ETH", startTime: 1_000, endTime: 2_000 },
      controller.signal,
    );
    controller.abort();
    resolvePage?.(
      Array.from({ length: 500 }, (_, index) => ({
        coin: "ETH",
        fundingRate: "0.00001",
        premium: "0",
        time: 1_000 + index,
      })),
    );
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(fundingHistory).toHaveBeenCalledTimes(1);
  });

  it("按 HL 的 500 条上限分页，并投影市场费率字段", async () => {
    const firstPage = Array.from({ length: 500 }, (_, index) => ({
      coin: "ETH",
      fundingRate: index === 0 ? "0.00001" : "0.00002",
      premium: "0.00003",
      time: 1_000 + index,
    }));
    const fundingHistory = vi
      .fn()
      .mockResolvedValueOnce(firstPage)
      .mockResolvedValueOnce([
        { coin: "ETH", fundingRate: "-0.00004", premium: "-0.00005", time: 1_500 },
      ]);
    const repository = new PerpsInfoRepository({ fundingHistory } as unknown as InfoClient);

    const rows = await repository.getMarketFundingHistory("ETH", 1_000, 2_000);

    expect(fundingHistory).toHaveBeenNthCalledWith(
      1,
      {
        coin: "ETH",
        startTime: 1_000,
        endTime: 2_000,
      },
      undefined,
    );
    expect(fundingHistory).toHaveBeenNthCalledWith(
      2,
      {
        coin: "ETH",
        startTime: 1_500,
        endTime: 2_000,
      },
      undefined,
    );
    expect(rows).toHaveLength(501);
    expect(rows[0]).toEqual({ coin: "ETH", fundingRate: "0.00001", time: 1_000 });
    expect(rows.at(-1)).toEqual({ coin: "ETH", fundingRate: "-0.00004", time: 1_500 });
  });

  it.each([
    { rowCount: 720, pageCount: 2 },
    { rowCount: 2_160, pageCount: 5 },
  ])("完整读取 $rowCount 条小时历史且无分页边界重复", async ({ rowCount, pageCount }) => {
    const startTime = 10_000;
    const endTime = startTime + (rowCount - 1) * HOUR_MS;
    const source = Array.from({ length: rowCount }, (_, index) => ({
      coin: "ETH",
      fundingRate: "0.00001",
      premium: "0.00002",
      time: startTime + index * HOUR_MS,
    }));
    const fundingHistory = vi.fn(
      ({ startTime: pageStartTime }: { startTime: number; endTime: number }) =>
        Promise.resolve(source.filter((row) => row.time >= pageStartTime).slice(0, 500)),
    );
    const repository = new PerpsInfoRepository({ fundingHistory } as unknown as InfoClient);

    const rows = await repository.getMarketFundingHistory("ETH", startTime, endTime);

    expect(fundingHistory).toHaveBeenCalledTimes(pageCount);
    expect(fundingHistory.mock.calls.every(([request]) => request.endTime === endTime)).toBe(true);
    expect(rows).toHaveLength(rowCount);
    expect(new Set(rows.map((row) => row.time)).size).toBe(rowCount);
    expect(rows.map((row) => row.time)).toEqual(source.map((row) => row.time));
  });

  it("第二页等待期间取消保留 reason，晚返回满页也不发第三页", async () => {
    const controller = new AbortController();
    const reason = new Error("Funding range changed");
    const page = Array.from({ length: 500 }, (_, index) => ({
      coin: "ETH",
      fundingRate: "0.00001",
      premium: "0",
      time: 1_000 + index,
    }));
    let resolveSecondPage: ((rows: typeof page) => void) | undefined;
    const fundingHistory = vi
      .fn()
      .mockResolvedValueOnce(page)
      .mockImplementationOnce(
        () =>
          new Promise<typeof page>((resolve) => {
            resolveSecondPage = resolve;
          }),
      );
    const repository = new PerpsInfoRepository({ fundingHistory } as unknown as InfoClient);
    const pending = repository.getMarketFundingHistory("ETH", 1_000, 3_000, controller.signal);
    await vi.waitFor(() => expect(fundingHistory).toHaveBeenCalledTimes(2));
    expect(fundingHistory).toHaveBeenNthCalledWith(
      2,
      { coin: "ETH", startTime: 1_500, endTime: 3_000 },
      controller.signal,
    );
    controller.abort(reason);
    resolveSecondPage?.(page.map((row) => ({ ...row, time: row.time + 500 })));
    await expect(pending).rejects.toBe(reason);
    expect(controller.signal.aborted).toBe(true);
    expect(fundingHistory).toHaveBeenCalledTimes(2);
  });
});
