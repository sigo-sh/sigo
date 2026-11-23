import type { ExchangeClient } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import { PerpMarket } from "../../domain/entities/PerpMarket";
import { PerpsExchangeRepository } from "./PerpsExchangeRepository";

function market(assetIndex: number): PerpMarket {
  return new PerpMarket({
    coin: "ETH",
    assetIndex,
    szDecimals: 4,
    maxLeverage: 25,
    onlyIsolated: false,
    isDelisted: false,
  });
}

function makeRepo(updateIsolatedMargin: ReturnType<typeof vi.fn>): PerpsExchangeRepository {
  const client = { updateIsolatedMargin } as unknown as ExchangeClient;
  return new PerpsExchangeRepository({
    client,
  });
}

describe("PerpsExchangeRepository.updateIsolatedMargin", () => {
  it("加保证金：deltaUsdc 正 → ntli 正整数微 USDC，isBuy=isLong", async () => {
    const fn = vi.fn().mockResolvedValue({ status: "ok" });
    await makeRepo(fn).updateIsolatedMargin(market(7), { deltaUsdc: "2.5", isLong: true });
    expect(fn).toHaveBeenCalledWith({ asset: 7, isBuy: true, ntli: 2_500_000 });
  });

  it("减保证金：deltaUsdc 负 → ntli 负", async () => {
    const fn = vi.fn().mockResolvedValue({ status: "ok" });
    await makeRepo(fn).updateIsolatedMargin(market(7), { deltaUsdc: "-2.5", isLong: false });
    expect(fn).toHaveBeenCalledWith({ asset: 7, isBuy: false, ntli: -2_500_000 });
  });

  it("超 6 位小数：向零取整（加 1.0000005 → 1000000，不进位）", async () => {
    const fn = vi.fn().mockResolvedValue({ status: "ok" });
    await makeRepo(fn).updateIsolatedMargin(market(7), { deltaUsdc: "1.0000005", isLong: true });
    expect(fn).toHaveBeenCalledWith({ asset: 7, isBuy: true, ntli: 1_000_000 });
  });

  it("减保证金同样向零取整（-1.0000009 → -1000000，绝不多减）", async () => {
    const fn = vi.fn().mockResolvedValue({ status: "ok" });
    await makeRepo(fn).updateIsolatedMargin(market(7), { deltaUsdc: "-1.0000009", isLong: true });
    expect(fn).toHaveBeenCalledWith({ asset: 7, isBuy: true, ntli: -1_000_000 });
  });

  it("ntli=0（金额取整后为 0）→ 抛错，不调 SDK", async () => {
    const fn = vi.fn();
    await expect(
      makeRepo(fn).updateIsolatedMargin(market(7), { deltaUsdc: "0.0000004", isLong: true }),
    ).rejects.toThrow("Invalid margin adjustment amount");
    expect(fn).not.toHaveBeenCalled();
  });

  it("NaN 金额 → 抛错，不调 SDK", async () => {
    const fn = vi.fn();
    await expect(
      makeRepo(fn).updateIsolatedMargin(market(7), { deltaUsdc: "abc", isLong: true }),
    ).rejects.toThrow("Invalid margin adjustment amount");
    expect(fn).not.toHaveBeenCalled();
  });
});
