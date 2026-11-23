// 现货订单 / 成交 / TWAP 服务端读（SIGLA-1823）：只留 spot、请求体与 perps `/server` 门同名读一致（bot 在途合并）。
import type { InfoClient } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import type { Address, Cloid } from "@sigla/shared-kernel/server";

import { SpotAccountActivityRepository } from "./SpotAccountActivityRepository";

const USER = ("0x" + "2".repeat(40)) as Address;

function order(coin: string, oid: number, extra: Record<string, unknown> = {}) {
  return {
    coin,
    side: "B",
    limitPx: "1.0",
    sz: "11.0",
    oid,
    timestamp: 1_000,
    triggerCondition: "N/A",
    isTrigger: false,
    triggerPx: "0.0",
    children: [],
    isPositionTpsl: false,
    reduceOnly: false,
    orderType: "Limit",
    origSz: "11.0",
    tif: "Gtc",
    cloid: null,
    ...extra,
  };
}

function fill(coin: string, tid: number, time: number) {
  return {
    coin,
    px: "4.5795",
    sz: "3.0",
    side: "B",
    time,
    startPosition: "0.0",
    dir: "Buy",
    closedPnl: "0.0",
    hash: "0x" + "1".repeat(64),
    oid: tid,
    crossed: true,
    fee: "0.0021",
    tid,
    feeToken: "PURR",
  };
}

describe("SpotAccountActivityRepository", () => {
  it("getOpenOrders：frontendOpenOrders 带 ALL_DEXS（与 perps 门同一请求体），只留 spot，cloid 缺省 null", async () => {
    const frontendOpenOrders = vi
      .fn()
      .mockResolvedValue([
        order("PURR/USDC", 1, { cloid: "0xbe27" }),
        order("ETH", 2),
        order("@107", 3),
        order("#1230", 4),
      ]);
    const repository = new SpotAccountActivityRepository({
      frontendOpenOrders,
    } as unknown as InfoClient);

    const orders = await repository.getOpenOrders(USER);

    expect(frontendOpenOrders).toHaveBeenCalledWith({ user: USER, dex: "ALL_DEXS" });
    expect(orders.map((o) => [o.coin, o.oid, o.cloid, o.side, o.tif])).toEqual([
      ["PURR/USDC", 1, "0xbe27", "buy", "Gtc"],
      ["@107", 3, null, "buy", "Gtc"],
    ]);
  });

  it("getHistoricalOrders / getOrderStatus：只认 spot；unknownOid 或非 spot → null", async () => {
    const historicalOrders = vi.fn().mockResolvedValue([
      { order: order("@107", 5), status: "canceled", statusTimestamp: 9 },
      { order: order("BTC", 6), status: "filled", statusTimestamp: 8 },
    ]);
    const orderStatus = vi
      .fn()
      .mockResolvedValueOnce({
        status: "order",
        order: { order: order("PURR/USDC", 7), status: "open", statusTimestamp: 3 },
      })
      .mockResolvedValueOnce({
        status: "order",
        order: { order: order("BTC", 8), status: "open", statusTimestamp: 3 },
      })
      .mockResolvedValueOnce({ status: "unknownOid" });
    const repository = new SpotAccountActivityRepository({
      historicalOrders,
      orderStatus,
    } as unknown as InfoClient);
    const cloid = ("0x" + "be".repeat(16)) as Cloid;

    expect(await repository.getHistoricalOrders(USER)).toMatchObject([
      { status: "canceled", statusTimestamp: 9, order: { coin: "@107", oid: 5 } },
    ]);
    expect(historicalOrders).toHaveBeenCalledWith({ user: USER }, undefined);
    await expect(repository.getOrderStatus(USER, cloid)).resolves.toMatchObject({
      status: "open",
      order: { coin: "PURR/USDC", oid: 7 },
    });
    await expect(repository.getOrderStatus(USER, 8)).resolves.toBeNull();
    await expect(repository.getOrderStatus(USER, 9)).resolves.toBeNull();
  });

  it("getFillsInWindow：满 2000 条按末条时间续页、tid 去重，只留 spot", async () => {
    const page1 = [
      ...Array.from({ length: 1999 }, (_, i) => fill("ETH", i + 1, 100 + i)),
      fill("@107", 5000, 3000),
    ];
    const page2 = [fill("@107", 5000, 3000), fill("PURR/USDC", 5001, 3100)];
    const userFillsByTime = vi.fn().mockResolvedValueOnce(page1).mockResolvedValueOnce(page2);
    const repository = new SpotAccountActivityRepository({
      userFillsByTime,
    } as unknown as InfoClient);

    const fills = await repository.getFillsInWindow(USER, 0, 4000);

    expect(userFillsByTime.mock.calls.map(([body]) => body)).toEqual([
      { user: USER, startTime: 0, endTime: 4000 },
      { user: USER, startTime: 3000, endTime: 4000 },
    ]);
    expect(fills.map((f) => [f.coin, f.tid, f.feeToken])).toEqual([
      ["@107", 5000, "PURR"],
      ["PURR/USDC", 5001, "PURR"],
    ]);
  });

  it("getTwapHistory / getTwapSliceFills：只留 spot 母单 / 子单，子单带 twapId", async () => {
    const state = (coin: string) => ({
      coin,
      user: USER,
      side: "B",
      sz: "10.0",
      executedSz: "0.0",
      executedNtl: "0.0",
      minutes: 30,
      reduceOnly: false,
      randomize: false,
      timestamp: 5_000,
    });
    const twapHistory = vi.fn().mockResolvedValue([
      { time: 5, state: state("PURR/USDC"), status: { status: "activated" }, twapId: 19342 },
      { time: 5, state: state("ETH"), status: { status: "activated" }, twapId: 19776 },
    ]);
    const userTwapSliceFills = vi.fn().mockResolvedValue([
      { fill: fill("PURR/USDC", 1, 6_000), twapId: 19342 },
      { fill: fill("ETH", 2, 6_000), twapId: 19776 },
    ]);
    const repository = new SpotAccountActivityRepository({
      twapHistory,
      userTwapSliceFills,
    } as unknown as InfoClient);

    expect(
      (await repository.getTwapHistory(USER)).map((e) => [e.twapId, e.status, e.time]),
    ).toEqual([[19342, "activated", 5_000]]);
    expect(await repository.getTwapSliceFills(USER)).toMatchObject([
      { twapId: 19342, coin: "PURR/USDC", px: "4.5795", sz: "3.0", feeToken: "PURR" },
    ]);
  });
});
