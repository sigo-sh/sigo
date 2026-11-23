import type { InfoClient } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import { PerpsInfoRepository } from "./PerpsInfoRepository";

/** HL `l2Book` 的 `levels` 是 `[bids, asks]`，各自最优在前。 */
function book(bids: ReadonlyArray<unknown>, asks: ReadonlyArray<unknown>) {
  return { coin: "ETH", time: 1_788_000_000_000, levels: [bids, asks] };
}

describe("PerpsInfoRepository.getBboSnapshot", () => {
  it("不带 nSigFigs/mantissa 请求 full precision l2Book，首档映射成 bid/ask", async () => {
    const l2Book = vi.fn().mockResolvedValue(
      book(
        [
          { px: "2451.9", sz: "5.0", n: 1 },
          { px: "2451.8", sz: "1.0", n: 1 },
        ],
        [
          { px: "2452.0", sz: "0.0048", n: 1 },
          { px: "2452.1", sz: "2.0", n: 1 },
        ],
      ),
    );
    const repository = new PerpsInfoRepository({ l2Book } as unknown as InfoClient);
    const abortController = new AbortController();

    const snapshot = await repository.getBboSnapshot("ETH", abortController.signal);

    expect(snapshot).toEqual({
      coin: "ETH",
      time: 1_788_000_000_000,
      bid: { px: "2451.9", sz: "5.0" },
      ask: { px: "2452.0", sz: "0.0048" },
    });
    expect(l2Book).toHaveBeenCalledWith({ coin: "ETH" }, abortController.signal);
  });

  it("单边空盘口交出该侧 null，不借用另一侧、不臆造 0", async () => {
    const l2Book = vi.fn().mockResolvedValue(book([], [{ px: "2452.0", sz: "1", n: 1 }]));
    const repository = new PerpsInfoRepository({ l2Book } as unknown as InfoClient);

    const snapshot = await repository.getBboSnapshot("ETH");

    expect(snapshot?.bid).toBeNull();
    expect(snapshot?.ask).toEqual({ px: "2452.0", sz: "1" });
  });

  it("两侧全空交出两个 null", async () => {
    const l2Book = vi.fn().mockResolvedValue(book([], []));
    const repository = new PerpsInfoRepository({ l2Book } as unknown as InfoClient);

    expect(await repository.getBboSnapshot("ETH")).toMatchObject({ bid: null, ask: null });
  });

  it("SDK 交出 null 时不产生快照", async () => {
    const l2Book = vi.fn().mockResolvedValue(null);
    const repository = new PerpsInfoRepository({ l2Book } as unknown as InfoClient);

    expect(await repository.getBboSnapshot("ETH")).toBeUndefined();
  });
});
