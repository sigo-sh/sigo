import type { ExchangeClient } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import { PerpMarket } from "../../domain/entities/PerpMarket";
import { PerpsExchangeRepository } from "./PerpsExchangeRepository";

function market(assetIndex: number): PerpMarket {
  return new PerpMarket({
    coin: "BTC",
    assetIndex,
    szDecimals: 3,
    maxLeverage: 50,
    onlyIsolated: false,
    isDelisted: false,
  });
}

describe("PerpsExchangeRepository.updateLeverage", () => {
  it("映射为 client.updateLeverage({ asset, isCross, leverage })", async () => {
    const updateLeverage = vi.fn().mockResolvedValue({ status: "ok" });
    const client = { updateLeverage } as unknown as ExchangeClient;
    const repo = new PerpsExchangeRepository({
      client,
    });

    await repo.updateLeverage(market(7), { isCross: false, leverage: 12 });

    expect(updateLeverage).toHaveBeenCalledWith({ asset: 7, isCross: false, leverage: 12 });
  });
});
