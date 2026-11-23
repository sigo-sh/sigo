import { describe, expect, it } from "vitest";

import { asAddress, type Address } from "@sigla/shared-kernel";

import type {
  VaultActiveTwap,
  VaultFill,
  VaultFunding,
  VaultHistoricalOrder,
  VaultOpenOrder,
  VaultTwapHistoryEntry,
} from "../domain/VaultAccountActivity";
import {
  mergeVaultFillHistory,
  mergeVaultFills,
  mergeVaultFundingHistory,
  mergeVaultFundings,
  mergeVaultOrderHistory,
  mergeVaultTwapActive,
  mergeVaultTwapHistory,
  projectVaultOpenOrders,
} from "./vaultAccountActivity";

const PARENT = asAddress("0xdfc24b077bc1425ad1dea75bcb6f8158e10df303");
const C1 = asAddress("0x010461c14e146ac35fe42271bdc1134ee31c703a");
const C2 = asAddress("0x31ca8395cf837de08b24da3f660e77761dfb974b");

function order(address: Address, oid: number, timestamp: number): VaultOpenOrder {
  return {
    address,
    oid,
    coin: "ETH",
    side: "buy",
    limitPx: "2701.9",
    sz: "0.2762",
    origSz: "0.2762",
    timestamp,
    reduceOnly: false,
    orderType: "Limit",
    triggerCondition: "N/A",
    triggerPx: "0.0",
    tif: "Alo",
    isPositionTpsl: false,
    attachedTpslLegs: [],
  };
}

function frame(orders: readonly VaultOpenOrder[], isTruncated = false) {
  return { orders, isTruncated };
}

describe("projectVaultOpenOrders", () => {
  it("合并 parent 与全部 component 的挂单，按下单时间倒序", () => {
    const state = projectVaultOpenOrders([
      frame([]),
      frame([order(C1, 1, 100), order(C1, 2, 300)]),
      frame([order(C2, 3, 200)]),
    ]);

    expect(state.orders.map((row) => [row.address, row.oid])).toEqual([
      [C1, 2],
      [C2, 3],
      [C1, 1],
    ]);
    expect(state.isTruncated).toBe(false);
  });

  it("同 oid 只出一行（订单全局唯一）", () => {
    const state = projectVaultOpenOrders([frame([order(C1, 7, 100)]), frame([order(C1, 7, 100)])]);
    expect(state.orders).toHaveLength(1);
  });

  it("任一地址被 HL 截断即整体截断，合并后只留最新 100 条", () => {
    const c1 = Array.from({ length: 100 }, (_, index) => order(C1, index, 1_000 + index));
    const c2 = Array.from({ length: 100 }, (_, index) => order(C2, 500 + index, 1_050 + index));
    const state = projectVaultOpenOrders([frame([]), frame(c1, true), frame(c2, true)]);

    expect(state.isTruncated).toBe(true);
    expect(state.orders).toHaveLength(100);
    expect(state.orders[0]?.oid).toBe(599);
    expect(state.orders.at(-1)?.timestamp).toBe(1_075);
  });

  it("各地址都没截断但合并后超过 100 条：截到 100 并标截断", () => {
    const c1 = Array.from({ length: 60 }, (_, index) => order(C1, index, index));
    const c2 = Array.from({ length: 60 }, (_, index) => order(C2, 100 + index, 1_000 + index));
    const state = projectVaultOpenOrders([frame(c1), frame(c2)]);

    expect(state.isTruncated).toBe(true);
    expect(state.orders).toHaveLength(100);
  });

  it("普通 vault（只有自身）原样退化", () => {
    const state = projectVaultOpenOrders([frame([order(PARENT, 1, 10)])]);
    expect(state.orders.map((row) => row.oid)).toEqual([1]);
    expect(state.isTruncated).toBe(false);
  });
});

function historical(
  address: Address,
  oid: number,
  status: string,
  statusTimestamp: number,
): VaultHistoricalOrder {
  return { address, order: order(address, oid, statusTimestamp - 1), status, statusTimestamp };
}

describe("mergeVaultOrderHistory", () => {
  it("合并多地址订单历史，按状态时间倒序，不截断", () => {
    const c1 = Array.from({ length: 2000 }, (_, index) =>
      historical(C1, index, "canceled", index * 2),
    );
    const c2 = Array.from({ length: 2000 }, (_, index) =>
      historical(C2, 10_000 + index, "filled", index * 2 + 1),
    );
    const merged = mergeVaultOrderHistory([[], c1, c2]);

    expect(merged).toHaveLength(4000);
    expect(merged.slice(0, 2).map((row) => [row.address, row.statusTimestamp])).toEqual([
      [C2, 3999],
      [C1, 3998],
    ]);
  });

  it("同一订单的不同状态事件各自成行；同一事件重复只留一行", () => {
    const merged = mergeVaultOrderHistory([
      [historical(C1, 1, "filled", 20), historical(C1, 1, "open", 10)],
      [historical(C1, 1, "filled", 20)],
    ]);
    expect(merged.map((row) => row.status)).toEqual(["filled", "open"]);
  });
});

function twapState(timestamp: number) {
  return {
    coin: "BTC",
    side: "sell" as const,
    sz: "1",
    executedSz: "0.5",
    executedNtl: "60000",
    minutes: 30,
    randomize: false,
    reduceOnly: false,
    timestamp,
  };
}

describe("TWAP 合并", () => {
  it("运行中 TWAP：多地址合并，按起始时间倒序，同 (地址, twapId) 去重", () => {
    const active = (address: Address, twapId: number, timestamp: number): VaultActiveTwap => ({
      address,
      twapId,
      state: twapState(timestamp),
    });
    const merged = mergeVaultTwapActive([
      [active(C1, 1, 100)],
      [active(C2, 2, 300), active(C2, 2, 300)],
    ]);
    expect(merged.map((row) => [row.address, row.twapId])).toEqual([
      [C2, 2],
      [C1, 1],
    ]);
  });

  it("TWAP 历史：多地址合并，按创建时间倒序", () => {
    const entry = (address: Address, twapId: number, time: number): VaultTwapHistoryEntry => ({
      address,
      time,
      state: twapState(time),
      status: "finished",
      twapId,
    });
    const merged = mergeVaultTwapHistory([[entry(C1, 1, 10)], [entry(C2, 2, 20)]]);
    expect(merged.map((row) => row.twapId)).toEqual([2, 1]);
  });

  it("子单成交：多地址合并，按 tid 去重、按成交时间倒序", () => {
    const fill = (address: Address, tid: number, timestamp: number): VaultFill => ({
      address,
      oid: 1,
      tid,
      coin: "BTC",
      side: "sell",
      px: "60000",
      sz: "0.1",
      timestamp,
      crossed: true,
      fee: "1",
      closedPnl: "0",
      hash: "0x0000000000000000000000000000000000000000000000000000000000000000",
    });
    const merged = mergeVaultFills([
      [fill(C1, 1, 10), fill(C1, 3, 30)],
      [fill(C2, 2, 20), fill(C2, 3, 30)],
    ]);
    expect(merged.map((row) => row.tid)).toEqual([3, 2, 1]);
  });
});

describe("成交 / 资金费合并（Trade History / Funding History）", () => {
  const fill = (address: Address, tid: number, timestamp: number, hash = "0xaa"): VaultFill => ({
    address,
    oid: tid,
    tid,
    coin: "PUMP",
    side: "buy",
    px: "0.005",
    sz: "28852",
    timestamp,
    crossed: false,
    dir: "Open Long",
    fee: "0",
    closedPnl: "0",
    hash,
  });

  it("成交：parent 空 + 两个 component，同一 tx hash 的两腿各成一行（去重键 tid 不是 hash）", () => {
    const merged = mergeVaultFills([
      [],
      [fill(C1, 11, 100, "0xsame"), fill(C1, 12, 50)],
      [fill(C2, 21, 100, "0xsame"), fill(C2, 22, 70)],
    ]);
    expect(merged.map((row) => [row.address, row.tid])).toEqual([
      [C1, 11],
      [C2, 21],
      [C2, 22],
      [C1, 12],
    ]);
  });

  it("成交：WS 增量与 HTTP 首帧重叠时按 tid 去重，新成交在前", () => {
    const http = [fill(C1, 2, 20), fill(C1, 1, 10)];
    const ws = [fill(C1, 3, 30), fill(C1, 2, 20)];
    expect(mergeVaultFills([ws, http]).map((row) => row.tid)).toEqual([3, 2, 1]);
  });

  const funding = (address: Address, time: number, coin: string, szi: string): VaultFunding => ({
    address,
    time,
    coin,
    usdc: "-0.5",
    szi,
    fundingRate: "0.0000125",
  });

  it("资金费：每地址每币一行、不按币轧差，同刻两个 component 的同币两腿都在；按结算时间倒序", () => {
    const merged = mergeVaultFundings([
      [],
      [funding(C1, 3_600_000, "USELESS", "75047"), funding(C1, 7_200_000, "USELESS", "75047")],
      [funding(C2, 7_200_000, "USELESS", "-64342")],
    ]);
    expect(merged.map((row) => [row.address, row.time, row.szi])).toEqual([
      [C1, 7_200_000, "75047"],
      [C2, 7_200_000, "-64342"],
      [C1, 3_600_000, "75047"],
    ]);
  });

  it("资金费：同地址同刻同币只留一条（WS 快照与 HTTP 首帧重叠）", () => {
    const merged = mergeVaultFundings([
      [funding(C1, 7_200_000, "ETH", "1")],
      [funding(C1, 7_200_000, "ETH", "1"), funding(C1, 3_600_000, "ETH", "1")],
    ]);
    expect(merged.map((row) => row.time)).toEqual([7_200_000, 3_600_000]);
  });
});

describe("覆盖下沿截齐（各地址被 HL 条数上限截断的时点不同）", () => {
  const fill = (address: Address, tid: number, timestamp: number): VaultFill => ({
    address,
    oid: tid,
    tid,
    coin: "ETH",
    side: "buy",
    px: "1",
    sz: "1",
    timestamp,
    crossed: false,
    fee: "0",
    closedPnl: "0",
    hash: "0xaa",
  });

  it("忙碌 component 到顶（coversFrom = 其最早一条）⇒ 合并表裁掉更早的、只剩空闲地址的尾巴", () => {
    const merged = mergeVaultFillHistory([
      { rows: [], coversFrom: null },
      { rows: [fill(C1, 3, 300), fill(C1, 2, 200)], coversFrom: 200 },
      { rows: [fill(C2, 9, 250), fill(C2, 1, 100)], coversFrom: null },
    ]);
    expect(merged.map((row) => row.tid)).toEqual([3, 9, 2]);
  });

  it("多个地址到顶取最晚的下沿；都没到顶则全量", () => {
    const reads = [
      { rows: [fill(C1, 3, 300), fill(C1, 2, 200)], coversFrom: 200 },
      { rows: [fill(C2, 9, 280), fill(C2, 8, 250)], coversFrom: 250 },
    ];
    expect(mergeVaultFillHistory(reads).map((row) => row.tid)).toEqual([3, 9, 8]);
    expect(
      mergeVaultFundingHistory([
        {
          rows: [{ address: C1, time: 1, coin: "ETH", usdc: "1", szi: "1", fundingRate: "0" }],
          coversFrom: null,
        },
      ]),
    ).toHaveLength(1);
  });
});
