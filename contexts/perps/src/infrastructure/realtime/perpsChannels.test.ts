/**
 * perpsChannels decode — 纯函数覆盖：此前逃逸在 repo 方法内的 cast/过滤/映射 bug 面。
 * 脱离 transport 直测 spec.decode。
 */
import { describe, expect, it, vi } from "vitest";

import type { AssetCtx } from "../../domain/entities/AssetCtx";
import {
  activeAssetDataChannel,
  allMidsChannel,
  assetCtxChannel,
  bboChannel,
  l2BookChannel,
  openOrdersChannel,
  tradesChannel,
  userFillsChannel,
} from "./perpsChannels";

describe("activeAssetDataChannel.decode", () => {
  const baseFrame = {
    user: "0x0000000000000000000000000000000000000001",
    coin: "SOL",
    availableToTrade: ["100", "90"],
    maxTradeSzs: ["10", "9"],
    markPx: "150",
  } as const;

  it.each([
    ["cross", 10],
    ["isolated", 7],
  ] as const)("保留 HL %s leverage 权威配置", (type, value) => {
    const decoded = activeAssetDataChannel.decode(
      { ...baseFrame, leverage: { type, value } },
      { user: baseFrame.user, coin: "SOL" },
    );

    expect(decoded?.tradingMode).toEqual({ marginMode: type, leverage: value });
  });
});

describe("allMidsChannel.decode", () => {
  it("有 mids → 返回全量 map", () => {
    expect(allMidsChannel.decode({ mids: { BTC: "9", "@1": "3" } }, undefined)).toEqual({
      BTC: "9",
      "@1": "3",
    });
  });
  it("缺 mids → undefined（过滤）", () => {
    expect(allMidsChannel.decode({}, undefined)).toBeUndefined();
  });
});

// SIGLA-1224：HIP-3（builder-deployed DEX）的 allMids 要单独一条订阅，key 不能跟主 DEX 撞车。
describe("allMidsChannel.key（HIP-3 dex 隔离）", () => {
  it("dex 缺省 → 主 DEX 的 `allMids`", () => {
    expect(allMidsChannel.key(undefined)).toBe("allMids");
  });
  it("传 dex 名字 → `allMids:<dex>`，与主 DEX 不同 key", () => {
    expect(allMidsChannel.key("xyz")).toBe("allMids:xyz");
    expect(allMidsChannel.key("xyz")).not.toBe(allMidsChannel.key(undefined));
  });
});

describe("l2BookChannel.decode", () => {
  const frame = {
    coin: "ETH",
    time: 1,
    levels: [[{ px: "3000", sz: "1", n: 2 }], [{ px: "3001", sz: "2", n: 3 }]],
  };
  it("coin 匹配 → 映射 bids/asks（丢弃 n）", () => {
    expect(l2BookChannel.decode(frame, "ETH")).toEqual({
      coin: "ETH",
      time: 1,
      bids: [{ px: "3000", sz: "1" }],
      asks: [{ px: "3001", sz: "2" }],
    });
  });
  it("coin 不匹配 → undefined", () => {
    expect(l2BookChannel.decode(frame, "BTC")).toBeUndefined();
  });
});

describe("bboChannel.decode", () => {
  const frame = {
    coin: "ETH",
    time: 1,
    bbo: [
      { px: "2451.9", sz: "5", n: 1 },
      { px: "2452.0", sz: "0.0048", n: 1 },
    ],
  };

  it("coin 匹配 → 投影真实双侧 BBO（丢弃 n）", () => {
    expect(bboChannel.decode(frame, "ETH")).toEqual({
      coin: "ETH",
      time: 1,
      bid: { px: "2451.9", sz: "5" },
      ask: { px: "2452.0", sz: "0.0048" },
    });
  });

  it("协议 null 单侧保持为空，不臆造 0", () => {
    expect(bboChannel.decode({ ...frame, bbo: [frame.bbo[0], null] }, "ETH")).toEqual({
      coin: "ETH",
      time: 1,
      bid: { px: "2451.9", sz: "5" },
      ask: null,
    });
  });

  it("coin 不匹配 → undefined", () => {
    expect(bboChannel.decode(frame, "BTC")).toBeUndefined();
  });
});

describe("tradesChannel.decode", () => {
  it("非数组 → undefined", () => {
    expect(tradesChannel.decode({ not: "array" }, "ETH")).toBeUndefined();
  });
  it("按 coin 过滤 + side 归一化（B→buy / A→sell）", () => {
    const raw = [
      { coin: "ETH", side: "B", px: "1", sz: "1", hash: "0xshared", time: 1, tid: 11 },
      { coin: "BTC", side: "A", px: "9", sz: "9", hash: "0xother", time: 2, tid: 12 },
      { coin: "ETH", side: "A", px: "2", sz: "2", hash: "0xshared", time: 3, tid: 13 },
    ];
    const trades = tradesChannel.decode(raw, "ETH");

    expect(trades).toHaveLength(2);
    expect(
      trades?.map((trade) => ({
        coin: trade.coin,
        side: trade.side,
        price: trade.price.toFixed(),
        size: trade.size.toFixed(),
        hash: trade.hash,
        timestamp: trade.timestamp,
        tid: trade.tid,
        identity: trade.identity,
        hasExplorerLink: trade.hasExplorerLink,
      })),
    ).toEqual([
      {
        coin: "ETH",
        side: "buy",
        price: "1",
        size: "1",
        hash: "0xshared",
        timestamp: 1,
        tid: 11,
        identity: "1:ETH:11",
        hasExplorerLink: true,
      },
      {
        coin: "ETH",
        side: "sell",
        price: "2",
        size: "2",
        hash: "0xshared",
        timestamp: 3,
        tid: 13,
        identity: "3:ETH:13",
        hasExplorerLink: true,
      },
    ]);
  });
});

describe("assetCtxChannel.decode", () => {
  const ctx = { markPx: "3000" } as unknown as AssetCtx;
  it("coin 匹配且有 ctx → 透传 ctx", () => {
    expect(assetCtxChannel.decode({ coin: "ETH", ctx }, "ETH")).toBe(ctx);
  });
  it("coin 不匹配 → undefined", () => {
    expect(assetCtxChannel.decode({ coin: "BTC", ctx }, "ETH")).toBeUndefined();
  });
  it("缺 ctx → undefined", () => {
    expect(assetCtxChannel.decode({ coin: "ETH" }, "ETH")).toBeUndefined();
  });
});

describe("account channel guards", () => {
  it("openOrders 混合快照只投影 perp，排除 @{index} 与 BASE/QUOTE spot", () => {
    const order = (oid: number, coin: string) => ({
      oid,
      coin,
      side: "B",
      limitPx: "1",
      sz: "1",
      origSz: "1",
      timestamp: 1,
      orderType: "Limit",
      reduceOnly: false,
      triggerCondition: "N/A",
      triggerPx: "0",
      tif: "Gtc",
      isPositionTpsl: false,
    });

    expect(
      openOrdersChannel.decode(
        {
          orders: [order(1, "ETH"), order(2, "@1035"), order(3, "PURR/USDC"), order(4, "xyz:ETH")],
        },
        "0xabc",
      ),
    ).toEqual([
      expect.objectContaining({ oid: 1, coin: "ETH" }),
      expect.objectContaining({ oid: 4, coin: "xyz:ETH" }),
    ]);
  });

  it("openOrders 缺 orders → undefined（不误发空集）", () => {
    expect(openOrdersChannel.decode({}, "0xabc")).toBeUndefined();
  });

  it("openOrders.open 带 dex: ALL_DEXS（省略默认只覆盖第一个 perp DEX，SIGLA-1290）", () => {
    const client = { openOrders: vi.fn() };
    const emit = vi.fn();

    const options = { onError: vi.fn() };

    openOrdersChannel.open(client as never, "0xabc" as never, emit, options);

    expect(client.openOrders).toHaveBeenCalledWith(
      { user: "0xabc", dex: "ALL_DEXS" },
      expect.any(Function),
      options,
    );
  });

  // openOrders.key 带 ALL_DEXS，不能跟 spot/outcome 的 `openOrders:${addr}` 撞车——撞车会让
  // transport.shared 按谁先订来决定实际传的 dex（非确定），同 SIGLA-1224 allMids 隔离的理由。
  it("openOrders.key 不跟 spot/outcome 的默认 dex key 撞车", () => {
    expect(openOrdersChannel.key("0xabc" as never)).toBe("openOrders:ALL_DEXS:0xabc");
    expect(openOrdersChannel.key("0xabc" as never)).not.toBe("openOrders:0xabc");
  });

  it("userFills 缺 fills → undefined", () => {
    expect(userFillsChannel.decode({}, "0xabc")).toBeUndefined();
  });

  it("userFills 混合快照只投影 perp，排除 spot 与 outcome", () => {
    const fill = (tid: number, coin: string) => ({
      tid,
      coin,
      oid: tid,
      side: "B",
      px: "1",
      sz: "1",
      time: 1,
      fee: "0",
      closedPnl: "0",
      hash: "0x1",
    });

    expect(
      userFillsChannel.decode(
        { fills: [fill(1, "ETH"), fill(2, "@1035"), fill(3, "#100")] },
        "0xabc",
      )?.items,
    ).toEqual([expect.objectContaining({ tid: 1, coin: "ETH" })]);
  });
});
