import type { ExchangeClient } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import { PerpMarket } from "../../domain/entities/PerpMarket";
import { PerpsExchangeRepository } from "./PerpsExchangeRepository";

const ETH = new PerpMarket({
  coin: "ETH",
  assetIndex: 4,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

describe("PerpsExchangeRepository.modifyOrder", () => {
  it("透传 oid 与已准备好的 modify order 到 SDK client.modify（顶层 always_place a:true）", async () => {
    const modify = vi.fn().mockResolvedValue({ status: "ok" });
    const client = { modify } as unknown as ExchangeClient;
    const repo = new PerpsExchangeRepository({
      client,
    });
    const order = {
      a: ETH.assetIndex,
      b: false,
      p: "1601",
      s: "0.5",
      r: true,
      t: { limit: { tif: "Alo" as const } },
    };

    await repo.modifyOrder(ETH, { oid: 42, order });

    expect(modify).toHaveBeenCalledWith({ oid: 42, order, a: true });
  });
});
