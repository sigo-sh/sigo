/**
 * buildClosePlans — close items → 市价平仓计划映射（纯函数）。
 *
 * 关键不变量：mid 取 allMids 全币种快照（非 per-coin assetCtx），跨币种全平不缺价；
 * 缺价币 mid="" 透传，由下游 buildMarketCloseVars 守卫跳过。
 */
import { describe, expect, it, vi } from "vitest";

import type { AllMids } from "@sigla/shared-kernel";

import { PerpMarket } from "../../../domain/entities/PerpMarket";
import { Position } from "../../../domain/entities/Position";
import { buildBulkCloseOrders, buildClosePlans, resolveCloseAllMids } from "./closeAll";

function market(coin: string, szDecimals = 3, perpDex: string | null = null): PerpMarket {
  return new PerpMarket({
    coin,
    assetIndex: 0,
    szDecimals,
    maxLeverage: 50,
    onlyIsolated: false,
    isDelisted: false,
    perpDex,
  });
}

function position(coin: string, signedSize: string): Position {
  return new Position({ coin, signedSize, entryPrice: "100", leverage: 10, marginMode: "cross" });
}

describe("buildClosePlans", () => {
  it("每仓 pct=100，mid 按 coin 从 allMids 快照取", () => {
    const mids: AllMids = { BTC: "50000", ETH: "3000" };
    const plans = buildClosePlans(
      [
        { position: position("BTC", "1"), market: market("BTC") },
        { position: position("ETH", "-2"), market: market("ETH") },
      ],
      mids,
    );

    expect(plans).toHaveLength(2);
    expect(plans[0]).toMatchObject({ pct: 100, mid: "50000" });
    expect(plans[1]).toMatchObject({ pct: 100, mid: "3000" });
  });

  it("非活跃币照样有价（allMids 全币种）——这正是 per-coin assetCtx 修不了的 bug", () => {
    // allMids 一份订阅覆盖全市场，无论该币是否为当前活跃市场
    const mids: AllMids = { BTC: "50000", SOL: "140", DOGE: "0.12" };
    const plans = buildClosePlans(
      [{ position: position("DOGE", "100"), market: market("DOGE") }],
      mids,
    );
    expect(plans[0]?.mid).toBe("0.12");
  });

  it("快照里缺该币 → mid=''（下游守卫跳过，不臆造价格）", () => {
    const plans = buildClosePlans([{ position: position("BTC", "1"), market: market("BTC") }], {});
    expect(plans[0]?.mid).toBe("");
  });

  it("空 items → 空计划", () => {
    expect(buildClosePlans([], { BTC: "50000" })).toEqual([]);
  });
});

describe("buildBulkCloseOrders", () => {
  it("Market 模式跨币各自定价并生成 FrontendMarket reduce-only 单", () => {
    const mids: AllMids = { BTC: "50000", ETH: "3000" };
    const orders = buildBulkCloseOrders(
      [
        { position: position("BTC", "1"), market: market("BTC") },
        { position: position("ETH", "-2"), market: market("ETH") },
      ],
      mids,
      "market",
    );

    expect(orders).toHaveLength(2);
    // long → 反向 sell，50000×(1−8%)=46000（平仓固定 8%，官方口径）
    expect(orders[0]).toMatchObject({
      side: "sell",
      size: "1",
      price: "46000",
      tif: "FrontendMarket",
      reduceOnly: true,
    });
    expect(orders[0]?.market.coin).toBe("BTC");
    // short → 反向 buy，3000×(1+8%)=3240
    expect(orders[1]).toMatchObject({
      side: "buy",
      size: "2",
      price: "3240",
      tif: "FrontendMarket",
      reduceOnly: true,
    });
    expect(orders[1]?.market.coin).toBe("ETH");
  });

  it("Limit at Mid 模式按 HL 价格规则四舍五入并生成 Gtc reduce-only 单", () => {
    const orders = buildBulkCloseOrders(
      [{ position: position("BTC", "1"), market: market("BTC") }],
      { BTC: "1234.56" },
      "limitAtMid",
    );

    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({
      side: "sell",
      size: "1",
      price: "1234.6",
      tif: "Gtc",
      reduceOnly: true,
    });
  });

  it("缺价币被守卫跳过（不臆造、不发空单）", () => {
    const orders = buildBulkCloseOrders(
      [
        { position: position("BTC", "1"), market: market("BTC") },
        { position: position("ETH", "-2"), market: market("ETH") },
      ],
      { ETH: "3000" }, // BTC 缺价
    );

    expect(orders).toHaveLength(1);
    expect(orders[0]?.market.coin).toBe("ETH");
  });

  it("flat 仓被守卫跳过", () => {
    expect(
      buildBulkCloseOrders([{ position: position("BTC", "0"), market: market("BTC") }], {
        BTC: "50000",
      }),
    ).toEqual([]);
  });

  it("sub-lot dust 仓被跳过（不抛错拖垮整批其余仓）", () => {
    // szDecimals=3 → lot 0.001；BTC 0.0001 sub-lot 对齐后归 0，须跳过而非抛错
    const orders = buildBulkCloseOrders(
      [
        { position: position("BTC", "0.0001"), market: market("BTC") },
        { position: position("ETH", "-2"), market: market("ETH") },
      ],
      { BTC: "50000", ETH: "3000" },
    );

    expect(orders).toHaveLength(1);
    expect(orders[0]?.market.coin).toBe("ETH");
  });

  it("绝对仓位小于 1e-10 时跳过", () => {
    expect(
      buildBulkCloseOrders(
        // szDecimals=11 令该数量不是 sub-lot，单独证明 1e-10 阈值守卫。
        [{ position: position("BTC", "0.00000000001"), market: market("BTC", 11) }],
        { BTC: "50000" },
        "limitAtMid",
      ),
    ).toEqual([]);
  });

  it("空 items → 空", () => {
    expect(buildBulkCloseOrders([], { BTC: "50000" })).toEqual([]);
  });
});

describe("resolveCloseAllMids", () => {
  const eth = { position: position("ETH", "1"), market: market("ETH") };
  const tsla = { position: position("xyz:TSLA", "0.04"), market: market("xyz:TSLA", 3, "xyz") };
  const nvda = { position: position("xyz:NVDA", "-1"), market: market("xyz:NVDA", 3, "xyz") };

  it("主 DEX allMids 快照覆盖全部 coin → 不额外取数", async () => {
    const fetchDexMids = vi.fn();
    const mids = await resolveCloseAllMids([eth], { ETH: "3000" }, fetchDexMids);
    expect(mids).toEqual({ ETH: "3000" });
    expect(fetchDexMids).not.toHaveBeenCalled();
  });

  it("HIP-3 coin 不在主 DEX allMids 里 → 按 DEX 去重补取并合并（allMids 不带 dex 只给第一个 perp DEX）", async () => {
    const fetchDexMids = vi.fn((dex: string) =>
      Promise.resolve<AllMids>(dex === "xyz" ? { "xyz:TSLA": "430.5", "xyz:NVDA": "180" } : {}),
    );
    const mids = await resolveCloseAllMids([eth, tsla, nvda], { ETH: "3000" }, fetchDexMids);
    expect(fetchDexMids).toHaveBeenCalledTimes(1);
    expect(fetchDexMids).toHaveBeenCalledWith("xyz");
    expect(mids).toMatchObject({ ETH: "3000", "xyz:TSLA": "430.5", "xyz:NVDA": "180" });
    expect(buildBulkCloseOrders([tsla], mids).map((o) => o.market.coin)).toEqual(["xyz:TSLA"]);
  });

  it("某 DEX 取价失败：该 DEX 仓位缺价跳过，其余照平（不拖垮整批）", async () => {
    const fetchDexMids = vi.fn(() => Promise.reject(new Error("network")));
    const mids = await resolveCloseAllMids([eth, tsla], { ETH: "3000" }, fetchDexMids);
    expect(buildBulkCloseOrders([eth, tsla], mids).map((o) => o.market.coin)).toEqual(["ETH"]);
  });

  it("主 DEX coin 缺价不补取（allMids 已是主 DEX 全集，缺价交给下游守卫）", async () => {
    const fetchDexMids = vi.fn();
    await resolveCloseAllMids([eth], {}, fetchDexMids);
    expect(fetchDexMids).not.toHaveBeenCalled();
  });
});
