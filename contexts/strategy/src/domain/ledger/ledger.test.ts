import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { SimulatedAccount } from "./account";
import { LedgerBridgeError, toLedger } from "./bridge";
import { fillFees, marketFillPrice } from "./fills";
import type { LedgerSnapshot } from "./ledgerSnapshot";
import { isolatedPositionMargin } from "./margin";

const BTC = {
  coin: "BTC",
  szDecimals: 5,
  maxLeverage: 40,
  marginTiers: [
    { lowerBound: "0", maxLeverage: 40 },
    { lowerBound: "150000000", maxLeverage: 20 },
  ],
};

describe("换算口 toLedger（ADR-0226 第 3 条）", () => {
  it("数量截到 szDecimals lot，向下", () => {
    expect(toLedger(0.123456789, { kind: "size", szDecimals: 5 }).toFixed()).toBe("0.12345");
  });

  it("价格按 HL 规则取整，买价向上、卖价向下（5 位有效数字、≤ 6 − szDecimals 位小数）", () => {
    // https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/tick-and-lot-size
    expect(toLedger(93665.8095, { kind: "price", szDecimals: 5, side: "buy" }).toFixed()).toBe(
      "93666",
    );
    expect(toLedger(93665.8095, { kind: "price", szDecimals: 5, side: "sell" }).toFixed()).toBe(
      "93665",
    );
    // szDecimals = 0 的币（如 kPEPE）：小数位上限 6，有效数字 5 → 0.012345678 → 0.012345 / 0.012346
    expect(toLedger(0.012345678, { kind: "price", szDecimals: 0, side: "sell" }).toFixed()).toBe(
      "0.012345",
    );
    expect(toLedger(0.012345678, { kind: "price", szDecimals: 0, side: "buy" }).toFixed()).toBe(
      "0.012346",
    );
  });

  it("金额 / 百分比只转换不取整：浮点值按 JS 最短十进制表示精确进入", () => {
    expect(toLedger(0.1 + 0.2, { kind: "amount" }).toFixed()).toBe("0.30000000000000004");
    expect(toLedger(50, { kind: "amount" }).toFixed()).toBe("50");
  });

  it("非有限值直接拒绝", () => {
    expect(() => toLedger(Number.NaN, { kind: "amount" })).toThrow(LedgerBridgeError);
    expect(() => toLedger(Number.POSITIVE_INFINITY, { kind: "size", szDecimals: 5 })).toThrow(
      LedgerBridgeError,
    );
  });
});

describe("成交价与手续费（spec §3）", () => {
  it("市价成交价 = 开盘价 ± 滑点，再按 HL 规则向对用户不利的方向取整", () => {
    const slippage = new BigNumber(5).div(10_000);
    // 93619 × 1.0005 = 93665.8095 → 93666；93619 × 0.9995 = 93572.1905 → 93572
    expect(marketFillPrice(new BigNumber("93619.0"), slippage, "buy", 5).toFixed()).toBe("93666");
    expect(marketFillPrice(new BigNumber("93619.0"), slippage, "sell", 5).toFixed()).toBe("93572");
  });

  it("价格过 10 万：取整到个位（整数价恒合法），不按 5 位有效数字截到十位", () => {
    const slippage = new BigNumber(5).div(10_000);
    // 101947 × 0.9995 = 101896.0265 → 卖 101896（不是 101890）；105283 × 1.0005 = 105335.6415 → 买 105336（不是 105340）
    expect(marketFillPrice(new BigNumber("101947"), slippage, "sell", 5).toFixed()).toBe("101896");
    expect(marketFillPrice(new BigNumber("105283"), slippage, "buy", 5).toFixed()).toBe("105336");
    expect(toLedger(99999.5, { kind: "price", szDecimals: 5, side: "buy" }).toFixed()).toBe(
      "100000",
    );
  });

  it("手续费 = 名义价值 × HL 费率 + 名义价值 × builder fee 5 bp，两项分开", () => {
    const fees = fillFees(new BigNumber("10000"), new BigNumber("0.00045"));
    expect(fees.hl.toFixed()).toBe("4.5");
    expect(fees.builder.toFixed()).toBe("5");
  });
});

describe("模拟账户", () => {
  const costs = {
    slippage: new BigNumber(0),
    hlFeeRate: new BigNumber("0.00045"),
    leverage: new BigNumber(2),
  };

  it("旧快照无需新字段：和新仓共用逐仓保证金推导，升级后立即按新口径强平且保留其余现金", () => {
    const isolatedCosts = { ...costs, leverage: new BigNumber(5) };
    const fresh = new SimulatedAccount(new BigNumber("10000"), BTC, isolatedCosts);
    fresh.executeMarket(
      {
        kind: "entry",
        id: "L",
        direction: "long",
        qty: 100,
        qtyType: "fixed",
        limit: null,
        reason: null,
      },
      new BigNumber("100"),
      1,
    );
    fresh.settleFunding(new BigNumber("0.001"), new BigNumber("100"));
    // 升级前已经存在的快照字段，不存杠杆或逐仓保证金；开仓手续费 9.5、累计资金费 −10。
    const legacy: LedgerSnapshot = {
      cash: "9980.5",
      position: {
        entryId: "L",
        direction: "long",
        size: "100",
        entryTime: 1,
        entryPrice: "100",
        entryHlFee: "4.5",
        entryBuilderFee: "5",
        entryReason: null,
        funding: "-10",
        lowest: "100",
        highest: "100",
      },
      fees: { hl: "4.5", builder: "5" },
      funding: "-10",
      limitEntries: [],
      exits: [],
      armed: [],
    };
    const restored = SimulatedAccount.restore(legacy, BTC, isolatedCosts);
    expect(restored.snapshot()).toEqual(fresh.snapshot());
    for (const account of [fresh, restored]) {
      if (account.position === null) throw new Error("no position");
      expect(isolatedPositionMargin(account.position, isolatedCosts.leverage).toFixed()).toBe(
        "1980.5",
      );
    }
    expect(restored.exitBand()).toEqual(fresh.exitBand());
    const bar = {
      time: 2,
      open: new BigNumber("100"),
      high: new BigNumber("101"),
      low: new BigNumber("80"),
      close: new BigNumber("90"),
    };
    fresh.processBar(bar);
    restored.processBar(bar);
    expect(restored.trades).toEqual(fresh.trades);
    expect(restored.trades[0]?.exitTrigger).toBe("liquidation");
    expect(restored.equity(bar.close).toFixed()).toBe("8000");
    expect(restored.snapshot()).toEqual(fresh.snapshot());
  });

  it("权益百分比（Pine 原义）：名义价值 = 权益 × 百分比，杠杆不放大；按成交价换算成数量并截 lot", () => {
    const account = new SimulatedAccount(new BigNumber("10000"), BTC, costs);
    account.executeMarket(
      {
        kind: "entry",
        id: "long",
        direction: "long",
        qty: 50,
        qtyType: "percent_of_equity",
        limit: null,
        reason: null,
      },
      new BigNumber("93666"),
      0,
    );
    // 10000 × 50% = 5000 名义（杠杆 2x 不参与）→ 5000 / 93666 = 0.053381… → 0.05338
    expect(account.position?.size.toFixed()).toBe("0.05338");
    expect(account.fills[0]?.notional).toBe("4999.89108");
  });

  it("权益百分比超过 100 表示加杠杆，超出「权益 × 杠杆」的部分截掉", () => {
    const entry = (qty: number) => {
      const account = new SimulatedAccount(new BigNumber("10000"), BTC, costs);
      account.executeMarket(
        {
          kind: "entry",
          id: "L",
          direction: "long",
          qty,
          qtyType: "percent_of_equity",
          limit: null,
          reason: null,
        },
        new BigNumber("93666"),
        0,
      );
      return account.position?.size.toFixed();
    };
    // 150% → 15000 名义 → 0.16014；300% 超过 2x 购买力 20000 → 截到 20000 / 93666 = 0.21352
    expect(entry(150)).toBe("0.16014");
    expect(entry(300)).toBe("0.21352");
  });

  it("超出购买力的数量截到「权益 × 杠杆」以内", () => {
    const account = new SimulatedAccount(new BigNumber("1000"), BTC, costs);
    account.executeMarket(
      {
        kind: "entry",
        id: "x",
        direction: "short",
        qty: 1,
        qtyType: "fixed",
        limit: null,
        reason: null,
      },
      new BigNumber("100000"),
      0,
    );
    // 1000 × 2 / 100000 = 0.02
    expect(account.position?.size.toFixed()).toBe("0.02");
  });

  it("不足一个 lot 的单子记为跳过，不成交", () => {
    const account = new SimulatedAccount(new BigNumber("10000"), BTC, costs);
    account.executeMarket(
      {
        kind: "entry",
        id: "tiny",
        direction: "long",
        qty: 0.000001,
        qtyType: "fixed",
        limit: null,
        reason: null,
      },
      new BigNumber("100000"),
      7,
    );
    expect(account.position).toBeNull();
    expect(account.skipped).toEqual([{ time: 7, orderId: "tiny", reason: "size_below_lot" }]);
  });

  it("反向 entry 先平后开；close 只平同 id 的仓位", () => {
    const account = new SimulatedAccount(new BigNumber("10000"), BTC, costs);
    const long = {
      kind: "entry",
      id: "L",
      direction: "long",
      qty: 0.1,
      qtyType: "fixed",
      limit: null,
      reason: "go long",
    } as const;
    account.executeMarket(long, new BigNumber("100"), 1);
    account.executeMarket({ kind: "close", id: "other", reason: null }, new BigNumber("105"), 2);
    expect(account.position?.entryId).toBe("L");
    account.executeMarket(
      {
        kind: "entry",
        id: "S",
        direction: "short",
        qty: 0.1,
        qtyType: "fixed",
        limit: null,
        reason: "flip",
      },
      new BigNumber("110"),
      3,
    );
    expect(account.position?.entryId).toBe("S");
    expect(account.trades).toHaveLength(1);
    expect(account.trades[0]).toMatchObject({
      entryId: "L",
      exitOrderId: "S",
      exitReason: "flip",
      grossPnl: "1",
      // 开 10 × (0.00045 + 0.0005) + 平 11 × (0.00045 + 0.0005)
      hlFee: "0.00945",
      builderFee: "0.0105",
      netPnl: "0.98005",
    });
  });
});
