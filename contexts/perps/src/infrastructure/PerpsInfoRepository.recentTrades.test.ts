import type { InfoClient } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import { PerpsInfoRepository } from "./PerpsInfoRepository";

describe("PerpsInfoRepository.getRecentTrades", () => {
  it("按原 coin 请求 recentTrades 并映射为 WS 同形成交", async () => {
    const recentTrades = vi.fn().mockResolvedValue([
      {
        coin: "MATIC",
        side: "B",
        px: "0.37035",
        sz: "24731.1",
        hash: "0xshared",
        time: 1_785_024_240_000,
        tid: 12_345,
        users: [
          "0x1111111111111111111111111111111111111111",
          "0x2222222222222222222222222222222222222222",
        ],
      },
    ]);
    const repository = new PerpsInfoRepository({ recentTrades } as unknown as InfoClient);
    const abortController = new AbortController();

    const [trade] = await repository.getRecentTrades("MATIC", abortController.signal);

    expect(trade).toMatchObject({
      coin: "MATIC",
      side: "buy",
      hash: "0xshared",
      timestamp: 1_785_024_240_000,
      tid: 12_345,
      identity: "1785024240000:MATIC:12345",
      hasExplorerLink: true,
      buyer: "0x1111111111111111111111111111111111111111",
      seller: "0x2222222222222222222222222222222222222222",
    });
    expect(trade?.price.toFixed()).toBe("0.37035");
    expect(trade?.size.toFixed()).toBe("24731.1");
    expect(recentTrades).toHaveBeenCalledWith({ coin: "MATIC" }, abortController.signal);
  });
});
