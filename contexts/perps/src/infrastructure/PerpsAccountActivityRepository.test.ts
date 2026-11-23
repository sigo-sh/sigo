// 主 perp DEX 的订单 / TWAP 服务端读（bot `hl__get_orders` / `hl__get_trade_history`，SIGLA-1823）：HL 这几个 `/info`
// 读回的是全品类（主 DEX + HIP-3 + spot + outcome），这里只留主 DEX perp，并验证发出的请求体（bot 侧 spot 门发同一份，
// 在途合并只打一次上游）。
import type { InfoClient } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import type { Address, Cloid } from "@sigla/shared-kernel";

import { PerpsAccountActivityRepository } from "./PerpsAccountActivityRepository";

const USER = ("0x" + "1".repeat(40)) as Address;

function order(coin: string, oid: number, extra: Record<string, unknown> = {}) {
  return {
    coin,
    side: "B",
    limitPx: "10.0",
    sz: "1.0",
    oid,
    timestamp: 1_000,
    triggerCondition: "N/A",
    isTrigger: false,
    triggerPx: "0.0",
    children: [],
    isPositionTpsl: false,
    reduceOnly: false,
    orderType: "Limit",
    origSz: "1.0",
    tif: "Gtc",
    cloid: null,
    ...extra,
  };
}

function fill(coin: string, tid: number) {
  return {
    coin,
    px: "100.0",
    sz: "0.5",
    side: "B",
    time: 2_000,
    startPosition: "0.0",
    dir: "Open Long",
    closedPnl: "0.0",
    hash: "0x" + "0".repeat(64),
    oid: tid,
    crossed: true,
    fee: "0.01",
    tid,
    feeToken: "USDC",
  };
}

function twapState(coin: string) {
  return {
    coin,
    user: USER,
    side: "B",
    sz: "1.0",
    executedSz: "0.0",
    executedNtl: "0.0",
    minutes: 30,
    reduceOnly: false,
    randomize: false,
    timestamp: 5_000,
  };
}

describe("PerpsAccountActivityRepository（主 DEX 订单 / TWAP 读）", () => {
  it("getMainDexOpenOrders：frontendOpenOrders 全 DEX 读，只留主 DEX perp", async () => {
    const frontendOpenOrders = vi
      .fn()
      .mockResolvedValue([order("BTC", 1), order("xyz:NVDA", 2), order("@107", 3)]);
    const repository = new PerpsAccountActivityRepository({
      frontendOpenOrders,
    } as unknown as InfoClient);

    const orders = await repository.getMainDexOpenOrders(USER);

    expect(frontendOpenOrders).toHaveBeenCalledWith({ user: USER, dex: "ALL_DEXS" });
    expect(orders.map((o) => o.oid)).toEqual([1]);
  });

  it("getMainDexHistoricalOrders：只留主 DEX perp，保留 cloid / tif / 状态事件", async () => {
    const historicalOrders = vi.fn().mockResolvedValue([
      {
        order: order("ETH", 7, { cloid: "0x" + "ab".repeat(16) }),
        status: "filled",
        statusTimestamp: 9,
      },
      { order: order("PURR/USDC", 8), status: "canceled", statusTimestamp: 8 },
      { order: order("#1230", 9), status: "open", statusTimestamp: 7 },
    ]);
    const repository = new PerpsAccountActivityRepository({
      historicalOrders,
    } as unknown as InfoClient);

    const entries = await repository.getMainDexHistoricalOrders(USER);

    expect(historicalOrders).toHaveBeenCalledWith({ user: USER }, undefined);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      status: "filled",
      statusTimestamp: 9,
      order: { coin: "ETH", oid: 7, cloid: "0x" + "ab".repeat(16), tif: "Gtc" },
    });
  });

  it("getMainDexOrderStatus：按 oid / cloid 单查；unknownOid 或非主 DEX perp → null", async () => {
    const cloid = ("0x" + "cd".repeat(16)) as Cloid;
    const orderStatus = vi
      .fn()
      .mockResolvedValueOnce({
        status: "order",
        order: { order: order("BTC", 11, { cloid }), status: "open", statusTimestamp: 3 },
      })
      .mockResolvedValueOnce({ status: "unknownOid" })
      .mockResolvedValueOnce({
        status: "order",
        order: { order: order("@107", 12), status: "open", statusTimestamp: 3 },
      });
    const repository = new PerpsAccountActivityRepository({ orderStatus } as unknown as InfoClient);

    await expect(repository.getMainDexOrderStatus(USER, cloid)).resolves.toMatchObject({
      status: "open",
      order: { coin: "BTC", oid: 11, cloid },
    });
    await expect(repository.getMainDexOrderStatus(USER, 404)).resolves.toBeNull();
    await expect(repository.getMainDexOrderStatus(USER, 12)).resolves.toBeNull();
    expect(orderStatus.mock.calls.map(([body]) => body)).toEqual([
      { user: USER, oid: cloid },
      { user: USER, oid: 404 },
      { user: USER, oid: 12 },
    ]);
  });

  it("getMainDexTwapHistory / getMainDexTwapSliceFills：只留主 DEX perp，子单成交带母单 twapId", async () => {
    const twapHistory = vi.fn().mockResolvedValue([
      { time: 5, state: twapState("ETH"), status: { status: "activated" }, twapId: 21 },
      { time: 5, state: twapState("PURR/USDC"), status: { status: "activated" }, twapId: 22 },
    ]);
    const userTwapSliceFills = vi.fn().mockResolvedValue([
      { fill: fill("ETH", 31), twapId: 21 },
      { fill: fill("PURR/USDC", 32), twapId: 22 },
    ]);
    const repository = new PerpsAccountActivityRepository({
      twapHistory,
      userTwapSliceFills,
    } as unknown as InfoClient);

    const history = await repository.getMainDexTwapHistory(USER);
    const slices = await repository.getMainDexTwapSliceFills(USER);

    expect(history.map((entry) => [entry.twapId, entry.status, entry.time])).toEqual([
      [21, "activated", 5_000],
    ]);
    expect(slices).toEqual([
      { twapId: 21, fill: expect.objectContaining({ tid: 31, coin: "ETH" }) },
    ]);
  });
});
