import { describe, expect, it } from "vitest";

import { asAddress } from "@sigla/shared-kernel";

import {
  decodeVaultActiveTwaps,
  decodeVaultFillsFrame,
  decodeVaultFundingHistory,
  decodeVaultFundingsFrame,
  decodeVaultHistoricalOrders,
  decodeVaultOpenOrdersFrame,
  decodeVaultTwapHistory,
  decodeVaultTwapSliceFills,
  decodeVaultUserFills,
} from "./vaultActivityWire";

const C1 = asAddress("0x010461c14e146ac35fe42271bdc1134ee31c703a");

// 2026-10-05 mainnet `openOrders` 订阅帧中的一条（HLP component 0x0104…）。
const WIRE_ORDER = {
  coin: "AVAX",
  side: "B",
  limitPx: "10.871",
  sz: "20.07",
  oid: 565487553809,
  timestamp: 1791176209436,
  triggerCondition: "N/A",
  isTrigger: false,
  triggerPx: "0.0",
  children: [],
  isPositionTpsl: false,
  reduceOnly: false,
  orderType: "Limit",
  origSz: "20.07",
  tif: "Alo",
  cloid: null,
};

describe("decodeVaultOpenOrdersFrame", () => {
  it("解码 perp 挂单、side 归一、标出来源地址", () => {
    const frame = decodeVaultOpenOrdersFrame(C1, { user: C1, orders: [WIRE_ORDER] });
    expect(frame).toEqual({
      orders: [
        {
          address: C1,
          oid: 565487553809,
          coin: "AVAX",
          side: "buy",
          limitPx: "10.871",
          sz: "20.07",
          origSz: "20.07",
          timestamp: 1791176209436,
          reduceOnly: false,
          orderType: "Limit",
          triggerCondition: "N/A",
          triggerPx: "0.0",
          tif: "Alo",
          isPositionTpsl: false,
          attachedTpslLegs: [],
        },
      ],
      isTruncated: false,
    });
  });

  it("恰 100 条（含非 perp）即视为被 HL 截断；非 perp 不出行", () => {
    const orders = [
      ...Array.from({ length: 99 }, (_, index) => ({ ...WIRE_ORDER, oid: index })),
      { ...WIRE_ORDER, oid: 999, coin: "@107" },
    ];
    const frame = decodeVaultOpenOrdersFrame(C1, { orders });
    expect(frame?.isTruncated).toBe(true);
    expect(frame?.orders).toHaveLength(99);
  });

  it("随附 TP/SL 腿原样带出；坏条目跳过；整帧不成形回 null", () => {
    const child = {
      orderType: "Take Profit Market",
      triggerCondition: "Price above 12",
      triggerPx: "12",
      limitPx: "12",
      sz: "20.07",
    };
    const frame = decodeVaultOpenOrdersFrame(C1, {
      orders: [{ ...WIRE_ORDER, children: [child] }, { coin: "ETH" }],
    });
    expect(frame?.orders).toHaveLength(1);
    expect(frame?.orders[0]?.attachedTpslLegs).toEqual([child]);
    expect(decodeVaultOpenOrdersFrame(C1, { nope: [] })).toBeNull();
  });
});

describe("decodeVaultHistoricalOrders", () => {
  it("解码状态事件，只留 perp", () => {
    const rows = decodeVaultHistoricalOrders(C1, [
      { order: WIRE_ORDER, status: "canceled", statusTimestamp: 1791176221820 },
      { order: { ...WIRE_ORDER, coin: "@1" }, status: "filled", statusTimestamp: 1 },
      { status: "filled" },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows?.[0]).toMatchObject({
      address: C1,
      status: "canceled",
      statusTimestamp: 1791176221820,
      order: { oid: 565487553809, side: "buy" },
    });
    expect(decodeVaultHistoricalOrders(C1, { error: "x" })).toBeNull();
  });
});

const WIRE_TWAP_STATE = {
  coin: "BTC",
  side: "A",
  sz: "1.0",
  executedSz: "0.5",
  executedNtl: "61000.0",
  minutes: 30,
  randomize: true,
  reduceOnly: false,
  timestamp: 1791170000000,
  user: C1,
};

describe("TWAP 解码", () => {
  it("twapStates 订阅帧 → 运行中 TWAP", () => {
    const active = decodeVaultActiveTwaps(C1, { user: C1, states: [[42, WIRE_TWAP_STATE]] });
    expect(active).toEqual([
      {
        address: C1,
        twapId: 42,
        state: {
          coin: "BTC",
          side: "sell",
          sz: "1.0",
          executedSz: "0.5",
          executedNtl: "61000.0",
          minutes: 30,
          randomize: true,
          reduceOnly: false,
          timestamp: 1791170000000,
        },
      },
    ]);
  });

  it("twapHistory：秒 → ms，error 带描述，未知状态收敛 unknown，触发价 / 止价可选", () => {
    const rows = decodeVaultTwapHistory(C1, [
      {
        time: 1791170000,
        state: { ...WIRE_TWAP_STATE, trigger: { px: "60000", above: true }, stopPx: "59000" },
        status: { status: "error", description: "Insufficient margin" },
        twapId: 7,
      },
      { time: 1791160000, state: WIRE_TWAP_STATE, status: { status: "paused" } },
    ]);
    expect(rows?.[0]).toMatchObject({
      address: C1,
      time: 1791170000000,
      status: "error",
      errorDescription: "Insufficient margin",
      twapId: 7,
      state: { triggerPx: "60000", stopPx: "59000" },
    });
    expect(rows?.[1]).toMatchObject({ status: "unknown", time: 1791160000000 });
    expect(rows?.[1]).not.toHaveProperty("twapId");
  });

  it("userTwapSliceFills → 成交（time → timestamp，crossed 缺省 false）", () => {
    const fills = decodeVaultTwapSliceFills(C1, [
      {
        fill: {
          coin: "BTC",
          px: "61000.0",
          sz: "0.1",
          side: "A",
          time: 1791170060000,
          startPosition: "0.0",
          dir: "Open Short",
          closedPnl: "0.0",
          hash: "0x0000000000000000000000000000000000000000000000000000000000000000",
          oid: 11,
          crossed: true,
          fee: "2.1",
          tid: 99,
          feeToken: "USDC",
        },
        twapId: 42,
      },
      { fill: { coin: "@3" } },
    ]);
    expect(fills).toEqual([
      {
        address: C1,
        oid: 11,
        tid: 99,
        coin: "BTC",
        side: "sell",
        px: "61000.0",
        sz: "0.1",
        timestamp: 1791170060000,
        crossed: true,
        dir: "Open Short",
        fee: "2.1",
        closedPnl: "0.0",
        hash: "0x0000000000000000000000000000000000000000000000000000000000000000",
      },
    ]);
  });
});

// 2026-10-05 mainnet `userFills`（HLP component 0x0104…）中的一条。
const WIRE_FILL = {
  coin: "PUMP",
  px: "0.004873",
  sz: "28852.0",
  side: "B",
  time: 1791170623000,
  startPosition: "-120000.0",
  dir: "Open Long",
  closedPnl: "0.0",
  hash: "0xc88998e49a6436d9ca030445dde10301050102ca356755ab6c524437596810c4",
  oid: 565514678641,
  crossed: false,
  fee: "-0.001",
  tid: 812345678901234,
  feeToken: "USDC",
  twapId: null,
};

describe("成交解码（Trade History）", () => {
  const decoded = {
    address: C1,
    oid: 565514678641,
    tid: 812345678901234,
    coin: "PUMP",
    side: "buy",
    px: "0.004873",
    sz: "28852.0",
    timestamp: 1791170623000,
    crossed: false,
    dir: "Open Long",
    fee: "-0.001",
    closedPnl: "0.0",
    hash: "0xc88998e49a6436d9ca030445dde10301050102ca356755ab6c524437596810c4",
  };

  it("info userFills：只留 perp，坏条目跳过；整份不成形回 null", () => {
    expect(
      decodeVaultUserFills(C1, [WIRE_FILL, { ...WIRE_FILL, coin: "@107" }, { coin: "ETH" }]),
    ).toEqual([decoded]);
    expect(decodeVaultUserFills(C1, { fills: [] })).toBeNull();
  });

  it("WS userFills 帧（快照与增量同形）→ 成交", () => {
    expect(decodeVaultFillsFrame(C1, { user: C1, isSnapshot: true, fills: [WIRE_FILL] })).toEqual([
      decoded,
    ]);
    expect(decodeVaultFillsFrame(C1, [WIRE_FILL])).toBeNull();
  });
});

describe("资金费解码（Funding History）", () => {
  const decoded = {
    address: C1,
    time: 1791169200006,
    coin: "BTC",
    usdc: "-0.683999",
    szi: "0.63244",
    fundingRate: "0.0000125",
  };

  it("info userFunding：取 delta，只认 funding 类型", () => {
    expect(
      decodeVaultFundingHistory(C1, [
        {
          time: 1791169200006,
          hash: "0x0000000000000000000000000000000000000000000000000000000000000000",
          delta: {
            type: "funding",
            coin: "BTC",
            usdc: "-0.683999",
            szi: "0.63244",
            fundingRate: "0.0000125",
            nSamples: null,
          },
        },
        { time: 1, hash: "0x0", delta: { type: "deposit", usdc: "1" } },
        { time: 2 },
      ]),
    ).toEqual([decoded]);
    expect(decodeVaultFundingHistory(C1, null)).toBeNull();
  });

  it("WS userFundings 帧（扁平条目，自带 time）→ 资金费", () => {
    expect(
      decodeVaultFundingsFrame(C1, {
        user: C1,
        isSnapshot: true,
        fundings: [
          {
            time: 1791169200006,
            coin: "BTC",
            usdc: "-0.683999",
            szi: "0.63244",
            fundingRate: "0.0000125",
            nSamples: null,
          },
        ],
      }),
    ).toEqual([decoded]);
    expect(decodeVaultFundingsFrame(C1, { user: C1 })).toBeNull();
  });
});
