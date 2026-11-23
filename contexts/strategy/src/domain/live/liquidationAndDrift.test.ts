import { describe, expect, it } from "vitest";

import type { LiveAccountFill } from "./account";
import { emptyLiveLedger, LiveLedger } from "./ledger";
import { bookLiveDrift, reconcileLiveFills } from "./reconcile";

// 实盘被强平与仓位偏差记账（SIGLA-2048，spec §11.5）：对账认出本账户的强平成交；仓位偏差按 HL 成交补记、残差对齐。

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

/** 本部署多 1 ETH @100（开仓单 L 在交易所上成交）。 */
function longOne(): LiveLedger {
  const ledger = new LiveLedger(emptyLiveLedger("1000"));
  ledger.rest({ intentId: "L", role: "entry", oid: 7, cloid: "c7" });
  reconcileLiveFills(ledger, {
    master: MASTER,
    coin: "ETH",
    fills: [fill({ tid: 1, sz: "1", px: "100" })],
    funding: [],
  });
  return ledger;
}

describe("reconcileLiveFills：被强平（SIGLA-2048）", () => {
  it("本账户被强平的成交（liquidatedUser = 主账户，大小写不论）：按强平平掉本部署的仓位，报 liquidated", () => {
    const ledger = longOne();

    const result = reconcileLiveFills(ledger, {
      master: MASTER,
      coin: "ETH",
      fills: [
        fill({
          tid: 2,
          oid: 900,
          sz: "1",
          px: "80",
          side: "sell",
          time: 2000,
          fee: "0.04",
          liquidatedUser: MASTER.toUpperCase().replace("0X", "0x"),
        }),
      ],
      funding: [],
    });

    expect(result.liquidated).toBe(true);
    expect(result.unexplained).toEqual([]);
    expect(ledger.snapshot()).toMatchObject({ position: null, realizedPnl: "-20", fees: "0.04" });
    expect(result.events).toMatchObject([
      { kind: "fill", fill: { orderId: "liquidation", action: "close", trigger: "liquidation" } },
      {
        kind: "trade",
        trade: { exitOrderId: "liquidation", exitTrigger: "liquidation", grossPnl: "-20" },
      },
    ]);
  });

  it("对手方的成交也带强平标记，但被强平的是别人：不是本部署的，交给偏差判定", () => {
    const ledger = longOne();
    const counterparty = fill({
      tid: 2,
      oid: 900,
      sz: "0.2",
      px: "80",
      time: 2000,
      liquidatedUser: "0x00000000000000000000000000000000000000bb",
    });

    const result = reconcileLiveFills(ledger, {
      master: MASTER,
      coin: "ETH",
      fills: [counterparty],
      funding: [],
    });

    expect(result).toMatchObject({ liquidated: false, unexplained: [counterparty], events: [] });
    expect(ledger.snapshot().position).toMatchObject({ size: "1" });
  });

  it("只被强平一部分（大仓位分批强平）：剩下的仓位照记，仍报 liquidated", () => {
    const ledger = longOne();

    const result = reconcileLiveFills(ledger, {
      master: MASTER,
      coin: "ETH",
      fills: [
        fill({ tid: 2, oid: 900, sz: "0.2", px: "80", side: "sell", liquidatedUser: MASTER }),
      ],
      funding: [],
    });

    expect(result.liquidated).toBe(true);
    expect(ledger.snapshot().position).toMatchObject({ size: "0.8", entryPrice: "100" });
  });
});

describe("bookLiveDrift：仓位偏差记进账本（SIGLA-2048）", () => {
  it("手动部分平仓：按 HL 成交价与手续费记一笔平仓，多出的价差盈亏算部署的", () => {
    const ledger = longOne();
    const manual = fill({
      tid: 2,
      oid: 901,
      sz: "0.5",
      px: "120",
      side: "sell",
      time: 3000,
      fee: "0.03",
    });

    const events = bookLiveDrift(ledger, {
      manualFills: [manual],
      target: { size: "0.5", entryPrice: "100" },
      time: 4000,
    });

    expect(ledger.snapshot()).toMatchObject({
      realizedPnl: "10",
      fees: "0.03",
      position: { entryId: "L", direction: "long", size: "0.5", entryPrice: "100" },
    });
    expect(events).toMatchObject([
      { kind: "fill", time: 3000, fill: { orderId: "manual", action: "close", trigger: "manual" } },
      { kind: "trade", time: 3000, trade: { exitOrderId: "manual", grossPnl: "10" } },
      { kind: "drift_settled", time: 4000, from: "1", to: "0.5" },
    ]);
  });

  it("手动加仓：并入本部署的仓位，开仓价按量加权，仍沿用原 entry id（脚本的离场声明照样管它）", () => {
    const ledger = longOne();

    const events = bookLiveDrift(ledger, {
      manualFills: [fill({ tid: 2, oid: 901, sz: "1", px: "120", time: 3000, fee: "0.05" })],
      target: { size: "2", entryPrice: "110" },
      time: 4000,
    });

    expect(ledger.snapshot()).toMatchObject({
      realizedPnl: "0",
      fees: "0.05",
      position: {
        entryId: "L",
        direction: "long",
        size: "2",
        entryPrice: "110",
        entryHlFee: "0.05",
      },
    });
    expect(events).toMatchObject([
      { kind: "fill", fill: { orderId: "manual", action: "open", trigger: "manual", size: "1" } },
      { kind: "drift_settled", from: "1", to: "2" },
    ]);
  });

  it("手动反手：先平掉本部署的仓位，多出来的按手动开的新空仓记，手续费按量拆", () => {
    const ledger = longOne();

    bookLiveDrift(ledger, {
      manualFills: [fill({ tid: 2, oid: 901, sz: "1.5", px: "110", side: "sell", fee: "0.03" })],
      target: { size: "-0.5", entryPrice: "110" },
      time: 4000,
    });

    expect(ledger.snapshot()).toMatchObject({
      realizedPnl: "10",
      fees: "0.03",
      position: { entryId: "manual", direction: "short", size: "0.5", entryHlFee: "0.01" },
    });
  });

  it("手动全平：仓位清零、记一笔平仓；先后几笔手动成交按时间回放", () => {
    const ledger = longOne();

    bookLiveDrift(ledger, {
      manualFills: [
        fill({ tid: 4, oid: 902, sz: "0.6", px: "90", side: "sell", time: 3500 }),
        fill({ tid: 3, oid: 901, sz: "0.4", px: "95", side: "sell", time: 3000 }),
      ],
      target: { size: "0", entryPrice: null },
      time: 4000,
    });

    expect(ledger.snapshot()).toMatchObject({ position: null, realizedPnl: "-8" });
  });

  it("成交解释不了的残差：直接对齐到交易所的仓位和开仓价，不记盈亏", () => {
    const ledger = longOne();

    const events = bookLiveDrift(ledger, {
      manualFills: [],
      target: { size: "0.7", entryPrice: "105" },
      time: 4000,
    });

    expect(ledger.snapshot()).toMatchObject({
      realizedPnl: "0",
      position: { entryId: "L", direction: "long", size: "0.7", entryPrice: "105" },
    });
    expect(events).toEqual([{ kind: "drift_settled", time: 4000, from: "1", to: "0.7" }]);
  });

  it("残差是交易所上已经空仓：清掉本部署的仓位与离场声明", () => {
    const ledger = longOne();
    ledger.declare({
      kind: "exit",
      id: "stop",
      fromEntry: "L",
      stop: 90,
      limit: null,
      trailOffset: null,
      trailPrice: null,
      reason: null,
    });

    bookLiveDrift(ledger, {
      manualFills: [],
      target: { size: "0", entryPrice: null },
      time: 4000,
    });

    expect(ledger.snapshot()).toMatchObject({ position: null, exits: [], realizedPnl: "0" });
  });

  it("只回放能解释偏差的最近那段手动成交：更早手动开了又平的不记进部署", () => {
    const ledger = longOne();

    bookLiveDrift(ledger, {
      manualFills: [
        fill({ tid: 2, oid: 901, sz: "1", px: "90", time: 2000 }),
        fill({ tid: 3, oid: 902, sz: "1", px: "95", side: "sell", time: 2500 }),
        fill({ tid: 4, oid: 903, sz: "1", px: "120", time: 3000 }),
      ],
      target: { size: "2", entryPrice: "110" },
      time: 4000,
    });

    expect(ledger.snapshot()).toMatchObject({
      realizedPnl: "0",
      position: { entryId: "L", size: "2", entryPrice: "110" },
    });
  });

  it("手续费按量拆到平仓与开仓两段：比例除不尽时两段加起来仍等于 HL 实收（精度漂移回归）", () => {
    const ledger = longOne();

    bookLiveDrift(ledger, {
      manualFills: [
        fill({
          tid: 2,
          oid: 901,
          sz: "3",
          px: "100",
          side: "sell",
          fee: "0.1",
          builderFee: "0.01",
        }),
      ],
      target: { size: "-2", entryPrice: "100" },
      time: 4000,
    });

    expect(ledger.snapshot()).toMatchObject({ fees: "0.1", builderFees: "0.01" });
    expect(ledger.snapshot().position).toMatchObject({ direction: "short", size: "2" });
  });
});

describe("reconcileLiveFills：资金费按方向归属（SIGLA-2048）", () => {
  it("账户上该币仓位和本部署方向相反（所有者手动反手）：那笔资金费不是本部署的", () => {
    const ledger = longOne();

    reconcileLiveFills(ledger, {
      master: MASTER,
      coin: "ETH",
      fills: [],
      funding: [{ time: 3_600_000, coin: "ETH", usdc: "-5", szi: "-0.5" }],
    });

    expect(ledger.snapshot()).toMatchObject({ funding: "0", position: { funding: "0" } });
  });
});
