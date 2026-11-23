import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import {
  ChaseOrder,
  Fill,
  PerpMarket,
  twapOrderFromActive,
  twapOrderFromHistoryEntry,
} from "@sigla/perps/testing";
import { SpotTwapFill, SpotTwapOrder } from "@sigla/spot/testing";

import {
  CHASE_ACTIVE_SORT_COLUMNS,
  CHASE_HISTORY_SORT_COLUMNS,
  sortChaseActiveRows,
  sortChaseHistoryRows,
  sortTwapActiveRows,
  sortTwapFillRows,
  sortTwapHistoryRows,
  TWAP_ACTIVE_SORT_COLUMNS,
  TWAP_FILL_SORT_COLUMNS,
  TWAP_HISTORY_SORT_COLUMNS,
  twapHistoryRuntimeSeconds,
  type ChaseSortRow,
  type TwapFillSortRow,
  type TwapOrderSortRow,
} from "./accountLiveActivityOrdering";

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

function perpTwap(
  id: string,
  fields: {
    readonly size: string;
    readonly startTime: number;
    readonly triggerPx?: string;
    readonly reduceOnly?: boolean;
  },
): TwapOrderSortRow & { readonly id: string } {
  return {
    id,
    type: "perps",
    marketLabel: "ETH-USDC",
    twap: twapOrderFromActive({
      twapId: 1,
      state: {
        coin: "ETH",
        side: "buy",
        sz: fields.size,
        executedSz: "0",
        executedNtl: "0",
        minutes: 30,
        randomize: false,
        reduceOnly: fields.reduceOnly ?? false,
        timestamp: fields.startTime,
        ...(fields.triggerPx !== undefined ? { triggerPx: fields.triggerPx } : {}),
      },
    }),
  };
}

function spotTwap(
  id: string,
  size: string,
  startTime: number,
): TwapOrderSortRow & { readonly id: string } {
  return {
    id,
    type: "spot",
    marketLabel: "PURR/USDC",
    twap: new SpotTwapOrder({
      coin: "PURR/USDC",
      side: "sell",
      size,
      executedSize: "0",
      executedNotional: "0",
      totalMinutes: 10,
      randomize: true,
      startTime,
      status: "activated",
    }),
  };
}

const ids = (rows: ReadonlyArray<{ readonly id: string }>): string[] => rows.map((row) => row.id);

describe("twapHistoryRuntimeSeconds", () => {
  it("已结束（终止 / 完成 / 停止 / 出错）取事件时刻 − 起始时刻（秒对秒 69）", () => {
    for (const status of ["terminated", "finished", "stopped", "error"]) {
      expect(
        twapHistoryRuntimeSeconds({
          status,
          startTime: 1_000_500,
          createdTime: 1_069_000,
          totalMinutes: 5,
        }),
      ).toBe(69);
    }
  });

  it("未结束或缺事件时刻取设定总时长", () => {
    expect(
      twapHistoryRuntimeSeconds({
        status: "activated",
        startTime: 0,
        createdTime: 10_000,
        totalMinutes: 5,
      }),
    ).toBe(300);
    expect(twapHistoryRuntimeSeconds({ status: "terminated", startTime: 0, totalMinutes: 5 })).toBe(
      300,
    );
  });

  it("起始时刻截到整秒再相减（官方 twapId 18633 / 18626 / 18646）", () => {
    const runtime = (startTime: number, createdTime: number) =>
      twapHistoryRuntimeSeconds({ status: "terminated", startTime, createdTime, totalMinutes: 5 });
    expect(runtime(1791381071002, 1791381115000)).toBe(44);
    expect(runtime(1791290367076, 1791290372000)).toBe(5);
    expect(runtime(1791412775914, 1791412812000)).toBe(37);
  });
});

describe("sortTwapActiveRows", () => {
  const rows = [
    perpTwap("small-late", { size: "0.1", startTime: 3_000 }),
    spotTwap("spot-big-early", "100", 1_000),
    perpTwap("mid-trigger", { size: "2", startTime: 2_000, triggerPx: "2500" }),
  ];

  it("默认 Size 降序按 BigNumber 比较（不按字符串）", () => {
    expect(ids(sortTwapActiveRows(rows, { column: "size", direction: "desc" }))).toEqual([
      "spot-big-early",
      "mid-trigger",
      "small-late",
    ]);
  });

  it("Running Time 越早开始越长；触发价只有 perps 有、缺值恒置后", () => {
    expect(ids(sortTwapActiveRows(rows, { column: "runningTime", direction: "desc" }))).toEqual([
      "spot-big-early",
      "mid-trigger",
      "small-late",
    ]);
    expect(ids(sortTwapActiveRows(rows, { column: "triggerPrice", direction: "asc" }))).toEqual([
      "mid-trigger",
      "small-late",
      "spot-big-early",
    ]);
  });

  it("Reduce Only / Terminate 不在可排序列集内（官方无 chevron）", () => {
    expect(TWAP_ACTIVE_SORT_COLUMNS).not.toContain("reduceOnly");
    expect(TWAP_ACTIVE_SORT_COLUMNS).not.toContain("terminate");
  });
});

describe("sortTwapHistoryRows", () => {
  const history = (
    id: string,
    status: "terminated" | "finished",
    time: number,
  ): TwapOrderSortRow & { readonly id: string } => ({
    id,
    type: "perps",
    marketLabel: "ETH-USDC",
    twap: twapOrderFromHistoryEntry({
      time,
      status,
      state: {
        coin: "ETH",
        side: "buy",
        sz: "1",
        executedSz: "0",
        executedNtl: "0",
        minutes: 5,
        randomize: false,
        reduceOnly: status === "finished",
        timestamp: 0,
      },
    }),
  });
  const rows = [
    history("early-terminated", "terminated", 68_000),
    history("late-finished", "finished", 300_000),
  ];

  it("Time 按事件时刻、Total Runtime 按实际运行时长、Reduce Only 按 No < Yes", () => {
    expect(ids(sortTwapHistoryRows(rows, { column: "time", direction: "desc" }))).toEqual([
      "late-finished",
      "early-terminated",
    ]);
    expect(ids(sortTwapHistoryRows(rows, { column: "totalRuntime", direction: "asc" }))).toEqual([
      "early-terminated",
      "late-finished",
    ]);
    expect(ids(sortTwapHistoryRows(rows, { column: "reduceOnly", direction: "asc" }))).toEqual([
      "early-terminated",
      "late-finished",
    ]);
  });

  it("每个可排序列都有排序值（未知列保持来源顺序）", () => {
    for (const column of TWAP_HISTORY_SORT_COLUMNS) {
      expect(sortTwapHistoryRows(rows, { column, direction: "asc" })).toHaveLength(2);
    }
    expect(ids(sortTwapHistoryRows(rows, { column: "unknown", direction: "desc" }))).toEqual(
      ids(rows),
    );
  });
});

describe("sortTwapFillRows", () => {
  const perpFill: TwapFillSortRow & { readonly id: string } = {
    id: "perp",
    type: "perps",
    marketLabel: "ETH-USDC",
    fill: new Fill({
      oid: 1,
      tid: 1,
      coin: "ETH",
      side: "buy",
      price: "2433.0",
      size: "0.1",
      timestamp: 2_000,
      dir: "Open Long",
      fee: "0.1",
      closedPnl: "0",
      hash: "0x0",
    }),
  };
  const spotFill: TwapFillSortRow & { readonly id: string } = {
    id: "spot",
    type: "spot",
    marketLabel: "PURR/USDC",
    fill: new SpotTwapFill({
      twapId: 1,
      tid: 2,
      oid: 2,
      coin: "PURR/USDC",
      side: "sell",
      px: "4.6252",
      sz: "3",
      timestamp: 1_000,
      fee: "0.0021",
      feeToken: "PURR",
      hash: "0x0",
    }),
  };

  it("默认 Time 降序；Trade Value 两类各取自己的成交额；现货无 Closed PNL 置后", () => {
    const rows = [spotFill, perpFill];
    expect(ids(sortTwapFillRows(rows, { column: "time", direction: "desc" }))).toEqual([
      "perp",
      "spot",
    ]);
    // perps 243.3 USDC vs spot 13.8756
    expect(ids(sortTwapFillRows(rows, { column: "tradeValue", direction: "asc" }))).toEqual([
      "spot",
      "perp",
    ]);
    expect(ids(sortTwapFillRows(rows, { column: "closedPnl", direction: "desc" }))).toEqual([
      "perp",
      "spot",
    ]);
    for (const column of TWAP_FILL_SORT_COLUMNS) {
      expect(sortTwapFillRows(rows, { column, direction: "asc" })).toHaveLength(2);
    }
  });
});

describe("Chase 排序", () => {
  const chase = (
    id: string,
    fields: {
      readonly createdAt: number;
      readonly totalSize: string;
      readonly remainingSize: string;
      readonly status: "active" | "completed" | "stopped";
      readonly endedAt?: number;
    },
  ): ChaseSortRow & { readonly id: string } => ({
    id,
    session: {
      market,
      boundaryPrice: null,
      reduceOnly: false,
      createdAt: fields.createdAt,
    },
    order: new ChaseOrder({
      totalSize: fields.totalSize,
      remainingSize: fields.remainingSize,
      filledNotional: new BigNumber(fields.totalSize)
        .minus(fields.remainingSize)
        .times(2000)
        .toFixed(),
      side: "buy",
      status: fields.status,
      createdAt: fields.createdAt,
      ...(fields.endedAt !== undefined ? { endedAt: fields.endedAt } : {}),
    }),
  });

  it("Active 默认 Creation Time 降序；% Completed 按 BigNumber 比较；Terminate 不可排", () => {
    const rows = [
      chase("old-half", { createdAt: 1_000, totalSize: "2", remainingSize: "1", status: "active" }),
      chase("new-tenth", {
        createdAt: 2_000,
        totalSize: "10",
        remainingSize: "9",
        status: "active",
      }),
    ];
    expect(ids(sortChaseActiveRows(rows, { column: "creationTime", direction: "desc" }))).toEqual([
      "new-tenth",
      "old-half",
    ]);
    expect(ids(sortChaseActiveRows(rows, { column: "completed", direction: "desc" }))).toEqual([
      "old-half",
      "new-tenth",
    ]);
    expect(CHASE_ACTIVE_SORT_COLUMNS).not.toContain("terminate");
  });

  it("History 默认 Time 降序；Total Runtime 缺值置后；Status Finished < Terminated", () => {
    const rows = [
      chase("stopped", {
        createdAt: 1_000,
        totalSize: "1",
        remainingSize: "1",
        status: "stopped",
      }),
      chase("completed", {
        createdAt: 2_000,
        totalSize: "1",
        remainingSize: "0",
        status: "completed",
        endedAt: 5_000,
      }),
    ];
    expect(ids(sortChaseHistoryRows(rows, { column: "time", direction: "desc" }))).toEqual([
      "completed",
      "stopped",
    ]);
    expect(ids(sortChaseHistoryRows(rows, { column: "totalRuntime", direction: "desc" }))).toEqual([
      "completed",
      "stopped",
    ]);
    expect(ids(sortChaseHistoryRows(rows, { column: "status", direction: "asc" }))).toEqual([
      "completed",
      "stopped",
    ]);
    for (const column of CHASE_HISTORY_SORT_COLUMNS) {
      expect(sortChaseHistoryRows(rows, { column, direction: "asc" })).toHaveLength(2);
    }
  });
});
