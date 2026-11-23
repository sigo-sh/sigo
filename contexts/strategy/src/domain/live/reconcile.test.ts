import { describe, expect, it } from "vitest";

import type { LiveAccountFill } from "./account";
import { LIVE_FLOOR_STOP_ID } from "./floor";
import { emptyLiveLedger, LiveLedger } from "./ledger";
import { reconcileLiveFills } from "./reconcile";

/** 委托绑定的主账户（HL 成交里的地址是小写）。 */
const MASTER = "0x00000000000000000000000000000000000000aa";

const fill = (overrides: Partial<LiveAccountFill>): LiveAccountFill => ({
  tid: 1,
  oid: 7,
  coin: "ETH",
  px: "100",
  sz: "0.5",
  side: "buy",
  time: 1000,
  fee: "0",
  builderFee: "0",
  ...overrides,
});

describe("reconcileLiveFills：按 HL 成交明细对账实盘账本", () => {
  it("同毫秒分叉只有一条完整仓位链时，先走能接完全部成交的分支", () => {
    const result = reconcileLiveFills(new LiveLedger(emptyLiveLedger("1000")), {
      master: MASTER,
      coin: "ETH",
      fills: [
        fill({ tid: 1, startPosition: "0", sz: "1" }),
        fill({ tid: 2, startPosition: "0", sz: "2" }),
        fill({ tid: 3, startPosition: "2", sz: "2", side: "sell" }),
      ],
      funding: [],
    });
    expect(result.unexplained.map(({ tid }) => tid)).toEqual([2, 3, 1]);
  });

  it("同毫秒有两条完整仓位链时按 tid 兜底", () => {
    const result = reconcileLiveFills(new LiveLedger(emptyLiveLedger("1000")), {
      master: MASTER,
      coin: "ETH",
      fills: [
        fill({ tid: 3, startPosition: "1", sz: "1", side: "sell" }),
        fill({ tid: 5, startPosition: "2", sz: "2", side: "sell" }),
        fill({ tid: 1, startPosition: "0", sz: "3" }),
        fill({ tid: 2, startPosition: "0", sz: "1" }),
        fill({ tid: 4, startPosition: "0", sz: "2" }),
      ],
      funding: [],
    });
    expect(result.unexplained.map(({ tid }) => tid)).toEqual([1, 2, 3, 4, 5]);
  });

  it("限价开仓单在两根之间成交：按 HL 成交开仓，手续费含 builder fee 只记一次，推开仓事件", () => {
    const ledger = new LiveLedger(emptyLiveLedger("1000"));
    ledger.rest({ intentId: "L", role: "entry", oid: 7, cloid: "c7" });

    const result = reconcileLiveFills(ledger, {
      master: MASTER,
      coin: "ETH",
      fills: [fill({ fee: "0.03", builderFee: "0.01" })],
      funding: [],
    });

    expect(ledger.snapshot()).toMatchObject({
      fees: "0.03",
      builderFees: "0.01",
      orders: [],
      position: {
        entryId: "L",
        direction: "long",
        size: "0.5",
        entryPrice: "100",
        entryHlFee: "0.02",
        entryBuilderFee: "0.01",
      },
    });
    expect(result.unexplained).toEqual([]);
    expect(result.events).toEqual([
      {
        kind: "fill",
        time: 1000,
        fill: {
          time: 1000,
          orderId: "L",
          action: "open",
          side: "buy",
          price: "100",
          size: "0.5",
          notional: "50",
          hlFee: "0.02",
          builderFee: "0.01",
          trigger: "limit",
          reason: null,
        },
      },
    ]);
  });

  it("回执已记过的 IOC 开仓：成交明细只补手续费，不重复开仓、不再推开仓", () => {
    const ledger = new LiveLedger(emptyLiveLedger("1000"));
    ledger.fill(
      {
        deploymentId: "d",
        key: { barOpenTime: 0, seq: 0 },
        override: { coin: "ETH", leverage: 3, maxOrderNotionalUsd: "3000" },
        action: {
          kind: "order",
          coin: "ETH",
          side: "buy",
          size: "1",
          type: "ioc",
          limitPx: null,
          reduceOnly: false,
        },
      },
      "L",
      null,
      { status: "filled", cloid: "c7", oid: 7, filledSize: "0.5", avgPx: "100" },
      900,
    );

    const result = reconcileLiveFills(ledger, {
      master: MASTER,
      coin: "ETH",
      // 回执是聚合后的一笔，HL 明细拆成两笔吃单
      fills: [
        fill({ tid: 1, sz: "0.2", fee: "0.012", builderFee: "0.004", time: 900 }),
        fill({ tid: 2, sz: "0.3", fee: "0.018", builderFee: "0.006", time: 900 }),
      ],
      funding: [],
    });

    // 不再推开仓，只记手续费修正（当时推出去的开仓手续费是暂记的 0）
    expect(result.events).toEqual([
      {
        kind: "fee_reconciled",
        time: 900,
        intentId: "L",
        oid: 7,
        size: "0.2",
        hlFee: "0.008",
        builderFee: "0.004",
      },
      {
        kind: "fee_reconciled",
        time: 900,
        intentId: "L",
        oid: 7,
        size: "0.3",
        hlFee: "0.012",
        builderFee: "0.006",
      },
    ]);
    expect(ledger.snapshot()).toMatchObject({
      fees: "0.03",
      builderFees: "0.01",
      position: { size: "0.5", entryPrice: "100", entryHlFee: "0.02", entryBuilderFee: "0.01" },
    });
    expect(ledger.equity("100").toFixed()).toBe("999.97");
  });

  it("交易所触发了止损：平掉仓位，产出触发方式为 stop 的交易记录，清掉挂单与保护签名", () => {
    const ledger = new LiveLedger(emptyLiveLedger("1000"));
    ledger.rest({ intentId: "L", role: "entry", oid: 7, cloid: "c7" });
    reconcileLiveFills(ledger, {
      master: MASTER,
      coin: "ETH",
      fills: [fill({})],
      funding: [],
    });
    ledger.rest({ intentId: "stop", role: "sl", oid: 10, cloid: null });
    ledger.protect("tpsl", "sig");

    const result = reconcileLiveFills(ledger, {
      master: MASTER,
      coin: "ETH",
      fills: [fill({ tid: 9, oid: 10, side: "sell", px: "90", fee: "0.02", time: 5000 })],
      funding: [],
    });

    expect(result.events.map((event) => event.kind)).toEqual(["fill", "trade"]);
    expect(result.events[1]).toMatchObject({
      kind: "trade",
      trade: { exitOrderId: "stop", exitTrigger: "stop", exitPrice: "90", grossPnl: "-5" },
    });
    expect(ledger.snapshot()).toMatchObject({
      position: null,
      orders: [],
      protection: { tpsl: null, trailing: null },
      realizedPnl: "-5",
      fees: "0.02",
    });
    expect(result.floorHit).toBe(false);
  });

  it("触发的是保底止损（SIGLA-2270）：照常平仓记账，并报「回撤上限触发」交给调用方停止部署", () => {
    const ledger = new LiveLedger(emptyLiveLedger("1000"));
    ledger.rest({ intentId: "L", role: "entry", oid: 7, cloid: "c7" });
    reconcileLiveFills(ledger, { master: MASTER, coin: "ETH", fills: [fill({})], funding: [] });
    ledger.rest({ intentId: LIVE_FLOOR_STOP_ID, role: "sl", oid: 10, cloid: null });

    const result = reconcileLiveFills(ledger, {
      master: MASTER,
      coin: "ETH",
      fills: [fill({ tid: 9, oid: 10, side: "sell", px: "70", time: 5000 })],
      funding: [],
    });

    expect(result.floorHit).toBe(true);
    expect(result.events[1]).toMatchObject({
      kind: "trade",
      trade: { exitOrderId: LIVE_FLOOR_STOP_ID, exitTrigger: "stop", exitPrice: "70" },
    });
    expect(ledger.snapshot().position).toBeNull();
  });

  it("同一批成交再拉到一次（起始时间含在内）：不重复记账；同一毫秒的新成交仍会记上", () => {
    const ledger = new LiveLedger(emptyLiveLedger("1000"));
    ledger.rest({ intentId: "L", role: "entry", oid: 7, cloid: "c7", size: "0.5" });
    const first = fill({ tid: 1, sz: "0.2", fee: "0.01", time: 1000 });
    reconcileLiveFills(ledger, {
      master: MASTER,
      coin: "ETH",
      fills: [first],
      funding: [],
    });
    const after = ledger.snapshot();
    // 只成交了一部分：交易所上还挂着剩下的 0.3
    expect(after.orders.map((order) => order.oid)).toEqual([7]);

    const replay = reconcileLiveFills(ledger, {
      master: MASTER,
      coin: "ETH",
      fills: [first],
      funding: [],
    });
    expect(replay.events).toEqual([]);
    expect(ledger.snapshot()).toEqual(after);

    // 同一毫秒、tid 不同的第二笔：同一张开仓单的剩余部分，加到同一个仓位上
    reconcileLiveFills(ledger, {
      master: MASTER,
      coin: "ETH",
      fills: [first, fill({ tid: 2, sz: "0.3", px: "110", fee: "0.015", time: 1000 })],
      funding: [],
    });
    expect(ledger.snapshot()).toMatchObject({
      fees: "0.025",
      orders: [],
      position: { entryId: "L", size: "0.5", entryPrice: "106", entryHlFee: "0.025" },
    });
  });

  it("本部署币上、但不是本部署单子的成交（手动交易）：原样交出，账本不动", () => {
    const ledger = new LiveLedger(emptyLiveLedger("1000"));
    ledger.rest({ intentId: "L", role: "entry", oid: 7, cloid: "c7" });
    const before = ledger.snapshot();
    const manual = fill({ tid: 5, oid: 999 });

    const result = reconcileLiveFills(ledger, {
      master: MASTER,
      coin: "ETH",
      fills: [manual, fill({ tid: 6, oid: 7, coin: "BTC" })],
      funding: [],
    });

    expect(result.unexplained).toEqual([manual]);
    expect(result.events).toEqual([]);
    expect(ledger.snapshot().position).toBe(before.position);
    expect(ledger.snapshot().fees).toBe(before.fees);
  });

  it("资金费按持仓期间归属：账户仓位比部署大时按比例分摊，空仓时的不算，同一笔只记一次", () => {
    const ledger = new LiveLedger(emptyLiveLedger("1000"));
    ledger.rest({ intentId: "L", role: "entry", oid: 7, cloid: "c7" });
    const funding = [
      // 开仓之前那个整点：部署还是空仓
      { time: 500, coin: "ETH", usdc: "-3", szi: "1" },
      // 持多 0.5，账户实际多 1.0（所有者手动加了仓）：付 2，本部署只分摊 1
      { time: 3_600_000, coin: "ETH", usdc: "-2", szi: "1" },
      { time: 3_600_000, coin: "BTC", usdc: "-9", szi: "0.1" },
    ];

    reconcileLiveFills(ledger, {
      master: MASTER,
      coin: "ETH",
      fills: [fill({})],
      funding,
    });
    reconcileLiveFills(ledger, {
      master: MASTER,
      coin: "ETH",
      fills: [],
      funding,
    });

    expect(ledger.snapshot()).toMatchObject({
      funding: "-1",
      position: { size: "0.5", funding: "-1" },
    });
    expect(ledger.equity("100").toFixed()).toBe("999");
  });

  it("仓位级止损按账户全仓平掉（含所有者手动加的部分）：只记本部署那份，多出来的交给偏差判定，不抛错", () => {
    const ledger = new LiveLedger(emptyLiveLedger("1000"));
    ledger.rest({ intentId: "L", role: "entry", oid: 7, cloid: "c7" });
    reconcileLiveFills(ledger, {
      master: MASTER,
      coin: "ETH",
      fills: [fill({})],
      funding: [],
    });
    ledger.rest({ intentId: "stop", role: "sl", oid: 10, cloid: null });

    const result = reconcileLiveFills(ledger, {
      master: MASTER,
      coin: "ETH",
      // 账户上是 0.8（本部署 0.5 + 手动 0.3），止损按全仓平掉
      fills: [
        fill({ tid: 9, oid: 10, side: "sell", px: "90", sz: "0.8", fee: "0.08", time: 5000 }),
      ],
      funding: [],
    });

    expect(ledger.snapshot()).toMatchObject({ position: null, realizedPnl: "-5", fees: "0.05" });
    expect(result.events.find((event) => event.kind === "trade")).toMatchObject({
      trade: { size: "0.5" },
    });
    expect(result.unexplained).toEqual([
      fill({ tid: 9, oid: 10, side: "sell", px: "90", sz: "0.3", fee: "0.03", time: 5000 }),
    ]);
  });

  it("对账游标随全部币的成交前进：别的币上的成交下次不再重拉重算", () => {
    const ledger = new LiveLedger(emptyLiveLedger("1000"));
    reconcileLiveFills(ledger, {
      master: MASTER,
      coin: "ETH",
      fills: [fill({ tid: 3, oid: 55, coin: "BTC", time: 7000 })],
      funding: [{ time: 3_600_000, coin: "BTC", usdc: "-1", szi: "0.1" }],
    });

    expect(ledger.snapshot()).toMatchObject({
      fillCursor: { time: 7000, tids: [3] },
      fundingCursor: 3_600_000,
    });
  });

  it("一笔成交拆成「回执已记」和「交易所新成交」两部分：两部分手续费加起来分毫不差", () => {
    const ledger = new LiveLedger(emptyLiveLedger("1000"));
    ledger.rest({ intentId: "L", role: "entry", oid: 7, cloid: "c7", size: "0.3" });
    ledger.fill(
      {
        deploymentId: "d",
        key: { barOpenTime: 0, seq: 0 },
        override: { coin: "ETH", leverage: 3, maxOrderNotionalUsd: "3000" },
        action: {
          kind: "order",
          coin: "ETH",
          side: "buy",
          size: "0.3",
          type: "gtc",
          limitPx: "100",
          reduceOnly: false,
        },
      },
      "L",
      null,
      { status: "partially_filled", cloid: "c7", oid: 7, filledSize: "0.1", avgPx: "100" },
      900,
    );

    // 0.3 里 0.1 回执已记、0.2 是交易所上新成交：1/3 的比例除不尽
    reconcileLiveFills(ledger, {
      master: MASTER,
      coin: "ETH",
      fills: [fill({ tid: 1, sz: "0.3", fee: "0.1", builderFee: "0.01", time: 900 })],
      funding: [],
    });

    expect(ledger.snapshot()).toMatchObject({ fees: "0.1", builderFees: "0.01" });
  });
});
