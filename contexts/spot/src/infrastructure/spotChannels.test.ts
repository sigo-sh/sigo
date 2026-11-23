/**
 * spotChannels decode — 纯函数覆盖 spot 专属过滤（openOrders 按 classifyMarket 挑 spot、
 * trades 按 coin 过滤、spotState 余额守卫）。
 */
import { describe, expect, it } from "vitest";

import {
  bboChannel,
  l2BookChannel,
  openOrdersChannel,
  spotDustingChannel,
  spotStateChannel,
  tradesChannel,
  twapStatesChannel,
  userFillsChannel,
  userTwapHistoryChannel,
  userTwapSliceFillsChannel,
} from "./spotChannels";

describe("openOrdersChannel.decode", () => {
  it("只留 spot coin 的单（classifyMarket==='spot'），归一化 side", () => {
    const raw = {
      orders: [
        {
          oid: 1,
          coin: "HYPE/USDC",
          side: "B",
          limitPx: "1",
          sz: "1",
          origSz: "1",
          timestamp: 0,
          orderType: "Limit",
        },
        {
          oid: 2,
          coin: "ETH",
          side: "A",
          limitPx: "2",
          sz: "2",
          origSz: "2",
          timestamp: 0,
          orderType: "Limit",
        },
      ],
    };
    const out = openOrdersChannel.decode(raw, "0xabc");
    expect(out).toHaveLength(1);
    expect(out?.[0]).toMatchObject({ oid: 1, coin: "HYPE/USDC", side: "buy" });
  });
  it("缺 orders → undefined", () => {
    expect(openOrdersChannel.decode({}, "0xabc")).toBeUndefined();
  });
  it.each(["Gtc", "Ioc", "Alo"] as const)(
    "富 shape 的 tif=%s 带进读模型（改单要回传原 TIF）",
    (tif) => {
      const out = openOrdersChannel.decode(
        {
          orders: [
            {
              oid: 1,
              coin: "PURR/USDC",
              side: "B",
              limitPx: "3.6",
              sz: "4",
              origSz: "4",
              timestamp: 0,
              orderType: "Limit",
              tif,
            },
          ],
        },
        "0xabc",
      );
      expect(out?.[0]?.tif).toBe(tif);
    },
  );
  it("精简 shape 没有 tif ⇒ 读模型缺省（不猜 Gtc）", () => {
    const out = openOrdersChannel.decode(
      {
        orders: [
          {
            oid: 1,
            coin: "PURR/USDC",
            side: "B",
            limitPx: "3.6",
            sz: "4",
            origSz: "4",
            timestamp: 0,
            orderType: "Limit",
          },
        ],
      },
      "0xabc",
    );
    expect(out?.[0]?.tif).toBeUndefined();
  });
});

describe("tradesChannel.decode", () => {
  it("按 spot pair id 过滤并逐行保留 transaction hash", () => {
    const raw = [
      { coin: "@147", side: "B", px: "1", sz: "1", hash: "0xshared", time: 1 },
      { coin: "@147", side: "A", px: "2", sz: "2", hash: "0xshared", time: 2 },
      { coin: "@999", side: "A", px: "9", sz: "9", hash: "0xother", time: 3 },
    ];
    expect(tradesChannel.decode(raw, "@147")).toEqual([
      { px: "1", sz: "1", side: "buy", hash: "0xshared", time: 1 },
      { px: "2", sz: "2", side: "sell", hash: "0xshared", time: 2 },
    ]);
  });
  it("保留 users 原始地址，交给读模型 ACL 容错解码", () => {
    const users = [
      "0x1111111111111111111111111111111111111111",
      "0x2222222222222222222222222222222222222222",
    ];
    const raw = [{ coin: "@147", side: "B", px: "1", sz: "1", hash: "0xshared", time: 1, users }];

    expect(tradesChannel.decode(raw, "@147")?.[0]?.users).toEqual(users);
  });
  it("非数组 → undefined", () => {
    expect(tradesChannel.decode({}, "@147")).toBeUndefined();
  });
});

describe("spotStateChannel.decode", () => {
  it("有 spotState → 透传完整账户快照；缺 → undefined", () => {
    expect(spotStateChannel.decode({ spotState: { balances: [] } }, "0xabc")).toEqual({
      balances: [],
      tokenToPortfolioBorrowRatio: [],
    });
    expect(spotStateChannel.decode({}, "0xabc")).toBeUndefined();
  });
});

describe("l2BookChannel.decode", () => {
  it("coin 不匹配 → undefined", () => {
    expect(l2BookChannel.decode({ coin: "@1", time: 0, levels: [[], []] }, "@2")).toBeUndefined();
  });
});

describe("userFillsChannel.decode", () => {
  it("只把 spot fill 与 cloid 送入 Chase 对账", () => {
    expect(
      userFillsChannel.decode(
        {
          isSnapshot: true,
          fills: [
            { coin: "HYPE/USDC", tid: 1, px: "12", sz: "0.5", cloid: "0x01" },
            { coin: "ETH", tid: 2, px: "3000", sz: "1", cloid: "0x02" },
          ],
        },
        "0xabc",
      ),
    ).toEqual({
      items: [{ tid: 1, px: "12", sz: "0.5", cloid: "0x01" }],
      isSnapshot: true,
    });
  });
});

describe("TWAP channels decode（用户级流按 market identity 切分）", () => {
  const spotState = {
    coin: "@107",
    side: "B",
    sz: "10",
    executedSz: "1",
    executedNtl: "25",
    minutes: 30,
    randomize: false,
    reduceOnly: false,
    timestamp: 1_760_000_000_000,
  };
  const perpState = { ...spotState, coin: "BTC" };

  it("twapStatesChannel 只留 spot 母单并归一 side", () => {
    const decoded = twapStatesChannel.decode(
      {
        states: [
          [1, perpState],
          [2, spotState],
        ],
      },
      "0xabc" as never,
    );

    expect(decoded).toEqual([
      {
        twapId: 2,
        state: {
          coin: "@107",
          side: "buy",
          sz: "10",
          executedSz: "1",
          executedNtl: "25",
          minutes: 30,
          randomize: false,
          timestamp: 1_760_000_000_000,
        },
      },
    ]);
  });

  it("userTwapHistoryChannel 只留 spot、秒→ms、摊平 error 描述并透传 isSnapshot", () => {
    const decoded = userTwapHistoryChannel.decode(
      {
        isSnapshot: true,
        history: [
          { time: 1_760_000_000, state: perpState, status: { status: "finished" } },
          {
            time: 1_760_000_100,
            state: spotState,
            status: { status: "error", description: "boom" },
            twapId: 9,
          },
        ],
      },
      "0xabc" as never,
    );

    expect(decoded?.isSnapshot).toBe(true);
    expect(decoded?.items).toHaveLength(1);
    expect(decoded?.items[0]).toMatchObject({
      time: 1_760_000_100_000,
      status: "error",
      errorDescription: "boom",
      twapId: 9,
    });
  });

  it("userTwapSliceFillsChannel 只留 spot 子单并保留母单 twapId 与占位 hash", () => {
    const fill = {
      tid: 3,
      oid: 4,
      coin: "@107",
      side: "A",
      px: "25",
      sz: "1",
      time: 1_760_000_050_000,
      fee: "0.01",
      feeToken: "USDC",
      hash: `0x${"0".repeat(64)}`,
    };
    const decoded = userTwapSliceFillsChannel.decode(
      {
        twapSliceFills: [
          { twapId: 1, fill: { ...fill, coin: "BTC" } },
          { twapId: 2, fill },
        ],
      },
      "0xabc" as never,
    );

    expect(decoded?.isSnapshot).toBe(false);
    expect(decoded?.items).toEqual([
      {
        twapId: 2,
        tid: 3,
        oid: 4,
        coin: "@107",
        side: "sell",
        px: "25",
        sz: "1",
        timestamp: 1_760_000_050_000,
        fee: "0.01",
        feeToken: "USDC",
        hash: `0x${"0".repeat(64)}`,
      },
    ]);
  });
});

describe("bboChannel.decode", () => {
  const frame = (coin: string) => ({
    coin,
    time: 7,
    bbo: [
      { px: "4.5795", sz: "10", n: 1 },
      { px: "4.6252", sz: "12", n: 2 },
    ],
  });

  it("解出真实最优买卖价（不带 grouping 语义）", () => {
    expect(bboChannel.decode(frame("@147"), "@147")).toEqual({
      coin: "@147",
      time: 7,
      bid: { px: "4.5795", sz: "10" },
      ask: { px: "4.6252", sz: "12" },
    });
  });

  it("channel key 与 l2Book 物理隔离，分组档帧不会进 BBO", () => {
    expect(bboChannel.key("@147")).toBe("bbo:@147");
    expect(l2BookChannel.key("@147")).toBe("l2Book:@147");
  });

  it("coin 不匹配即丢弃", () => {
    expect(bboChannel.decode(frame("@1"), "@147")).toBeUndefined();
  });

  it("单边空盘口保留协议 null，不臆造 0", () => {
    const raw = { coin: "@147", time: 8, bbo: [null, { px: "4.6252", sz: "12", n: 2 }] };
    expect(bboChannel.decode(raw, "@147")).toEqual({
      coin: "@147",
      time: 8,
      bid: null,
      ask: { px: "4.6252", sz: "12" },
    });
  });
});

describe("spotDustingChannel.decode（webData3 userState.optOutOfSpotDusting）", () => {
  const USER = "0x7fea6971eb1663623690edbb779a05dd9440d824";
  const frame = (userState: Record<string, unknown>) => ({ userState, perpDexStates: [] });

  it("字段缺省 = 未退出 ⇒ dusting 开启（HL 只在退出时下发该字段）", () => {
    expect(spotDustingChannel.decode(frame({ user: USER }), USER)).toBe(true);
  });

  it("optOutOfSpotDusting: true ⇒ dusting 关闭", () => {
    expect(spotDustingChannel.decode(frame({ user: USER, optOutOfSpotDusting: true }), USER)).toBe(
      false,
    );
  });

  it("显式 false 同样视作开启", () => {
    expect(spotDustingChannel.decode(frame({ user: USER, optOutOfSpotDusting: false }), USER)).toBe(
      true,
    );
  });

  it("缺 userState 的帧丢弃，不臆造默认值", () => {
    expect(spotDustingChannel.decode({}, USER)).toBeUndefined();
  });

  it("channel key 按用户隔离", () => {
    expect(spotDustingChannel.key(USER)).toBe(`webData3:${USER}`);
  });
});
