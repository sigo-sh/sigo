import type { InfoClient } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import { PerpsInfoRepository } from "./PerpsInfoRepository";

function fill(coin: string, crossed: boolean) {
  return {
    oid: 1,
    tid: coin.length,
    coin,
    side: "B" as const,
    px: "10",
    sz: "2",
    time: 1,
    crossed,
    fee: "0.01",
    closedPnl: "0",
    hash: "0xabc",
  };
}

describe("PerpsInfoRepository.getFirstFillAt", () => {
  it("从 startTime 0 读首页，取最早一笔（不假设响应已排序）", async () => {
    const userFillsByTime = vi
      .fn()
      .mockResolvedValue([fill("ETH", true), { ...fill("BTC", true), time: 10 }]);
    const repo = new PerpsInfoRepository({ userFillsByTime } as unknown as InfoClient);
    await expect(repo.getFirstFillAt("0xabc" as never)).resolves.toBe(1);
    expect(userFillsByTime).toHaveBeenCalledWith({ user: "0xabc", startTime: 0 }, undefined);
  });

  it("没有成交返回 null", async () => {
    const repo = new PerpsInfoRepository({
      userFillsByTime: vi.fn().mockResolvedValue([]),
    } as unknown as InfoClient);
    await expect(repo.getFirstFillAt("0xabc" as never)).resolves.toBeNull();
  });
});

describe("PerpsInfoRepository.getUserFills", () => {
  it("窗口成交交给 HL 聚合，保留价格和数量 wire 原串", async () => {
    const userFillsByTime = vi
      .fn()
      .mockResolvedValue([
        { ...fill("ETH", true), dir: "Close Short", px: "2613.0772", sz: "0.2000" },
        fill("BTC", true),
      ]);
    const repo = new PerpsInfoRepository({ userFillsByTime } as unknown as InfoClient);
    const result = await repo.getUserFillsByTime("0xabc" as never, "ETH", 1000, 2000);
    expect(userFillsByTime).toHaveBeenCalledWith(
      { user: "0xabc", startTime: 1000, endTime: 2000, aggregateByTime: true },
      undefined,
    );
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ px: "2613.0772", sz: "0.2000", dir: "Close Short" });
  });
  it("把 aggregateByTime 交给 HL，并只发布 perp fills 的 maker/taker 语义", async () => {
    const userFills = vi
      .fn()
      .mockResolvedValue([fill("ETH", false), fill("@1", true), fill("#100", true)]);
    const repository = new PerpsInfoRepository({ userFills } as unknown as InfoClient);

    const result = await repository.getUserFills("0xabc" as never, true);

    expect(userFills).toHaveBeenCalledWith({ user: "0xabc", aggregateByTime: true });
    expect(result).toEqual([expect.objectContaining({ coin: "ETH", crossed: false })]);
  });
});
