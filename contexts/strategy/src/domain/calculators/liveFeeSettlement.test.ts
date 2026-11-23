import { describe, expect, it } from "vitest";

import type { DeploymentEvent } from "../entities/deployment";
import type { ClosedTrade, Fill } from "../ledger/records";
import { liveFeeSettlements, type SequencedEvent } from "./liveFeeSettlement";

const T = Date.UTC(2026, 10, 6, 14);

const fill = (overrides: Partial<Fill>): Fill => ({
  time: T,
  orderId: "L",
  action: "open",
  side: "buy",
  price: "100000",
  size: "0.04",
  notional: "4000",
  hlFee: "0",
  builderFee: "0",
  trigger: "market",
  reason: null,
  ...overrides,
});

const trade = (overrides: Partial<ClosedTrade>): ClosedTrade => ({
  entryId: "L",
  direction: "long",
  size: "0.04",
  entryTime: T - 3_600_000,
  entryPrice: "99000",
  exitTime: T,
  exitPrice: "100000",
  grossPnl: "40",
  hlFee: "1.5",
  builderFee: "0.8",
  funding: "-0.2",
  forfeitedMargin: "0",
  netPnl: "37.5",
  mae: "0",
  mfe: "40",
  maePct: "0",
  mfePct: "1",
  entryReason: null,
  exitOrderId: "X",
  exitTrigger: "market",
  exitReason: null,
  ...overrides,
});

/**
 * 一次收盘下单回执写下的事件（`applyLiveReceipt` 的顺序：live_write → fill → trade? → partial_fill?），从 `seq` 起编号。
 */
function receipt(
  seq: number,
  options: {
    readonly intentId: string;
    readonly oid: number;
    readonly size: string;
    readonly requested?: string;
    readonly reduceOnly?: boolean;
    readonly fill?: Partial<Fill>;
    readonly trade?: ClosedTrade;
    readonly time?: number;
    /** 停止 / 换版本这类生命周期写：回执照写 filled，不记 partial_fill。 */
    readonly lifecycle?: boolean;
  },
): SequencedEvent[] {
  const time = options.time ?? T;
  const requested = options.requested ?? options.size;
  const partial = requested !== options.size;
  const lifecycle = options.lifecycle === true;
  const events: DeploymentEvent[] = [
    {
      kind: "live_write",
      time,
      intentId: options.intentId,
      request: {
        deploymentId: "d",
        key: { barOpenTime: time, seq: 0 },
        override: { coin: "BTC", leverage: 3, maxOrderNotionalUsd: "100000" },
        action: {
          kind: "order",
          coin: "BTC",
          side: options.reduceOnly === true ? "sell" : "buy",
          size: requested,
          type: "ioc",
          limitPx: null,
          reduceOnly: options.reduceOnly === true,
        },
      },
      outcome: {
        status: partial && !lifecycle ? "partially_filled" : "filled",
        cloid: `c${options.oid}`,
        oid: options.oid,
        filledSize: options.size,
        avgPx: "100000",
      },
    },
    {
      kind: "fill",
      time,
      fill: fill({ time, orderId: options.intentId, size: options.size, ...options.fill }),
    },
    ...(options.trade === undefined
      ? []
      : [{ kind: "trade" as const, time, trade: options.trade }]),
    ...(partial && !lifecycle
      ? [
          {
            kind: "partial_fill" as const,
            time,
            intentId: options.intentId,
            requestedSize: requested,
            filledSize: options.size,
          },
        ]
      : []),
  ];
  return events.map((event, index) => ({ seq: seq + index, event }));
}

describe("liveFeeSettlements：实盘回执成交按 HL 实收手续费结算（SIGLA-2054，spec §11.5）", () => {
  it("回执成交还没对账：手续费是回执暂记数，标暂记；交易所上触发的成交（不经回执）不进表", () => {
    const events: SequencedEvent[] = [
      ...receipt(1, { intentId: "L", oid: 77, size: "0.04" }),
      {
        seq: 3,
        event: {
          kind: "fill",
          time: T + 60_000,
          fill: fill({
            orderId: "stop",
            action: "close",
            side: "sell",
            hlFee: "1.2",
            builderFee: "0.4",
          }),
        },
      },
    ];

    const settled = liveFeeSettlements(events);

    expect([...settled.fills]).toEqual([
      [2, { hlFee: "0", builderFee: "0", provisional: true, requestedSize: null }],
    ]);
    expect([...settled.trades]).toEqual([]);
  });

  it("对账按 oid 补上实收：只对上一部分仍是暂记（没对上的按回执暂记数按量摊），HL 的几笔成交凑齐了才是实收", () => {
    const reconciled = (seq: number, size: string, hlFee: string, builderFee: string) => ({
      seq,
      event: {
        kind: "fee_reconciled" as const,
        time: T + 30_000,
        intentId: "L",
        oid: 77,
        size,
        hlFee,
        builderFee,
      },
    });
    // 回执暂记了 0.8（Bot 回执现在不带手续费、记 0；这里给个非零数验按量摊）
    const sent = receipt(1, { intentId: "L", oid: 77, size: "0.04", fill: { hlFee: "0.8" } });
    const other = { seq: 4, event: { ...reconciled(4, "0.01", "9", "9").event, oid: 78 } };

    expect(
      liveFeeSettlements([...sent, reconciled(3, "0.03", "1", "0.5"), other]).fills.get(2),
    ).toEqual({
      hlFee: "1.2",
      builderFee: "0.5",
      provisional: true,
      requestedSize: null,
    });
    expect(
      liveFeeSettlements([
        ...sent,
        reconciled(3, "0.03", "1", "0.5"),
        reconciled(4, "0.01", "0.3", "0.1"),
      ]).fills.get(2),
    ).toEqual({ hlFee: "1.3", builderFee: "0.6", provisional: false, requestedSize: null });
  });

  it("IOC 只成交了一部分：带上下单的数量；停止等生命周期写不记 partial_fill、回执写 filled 也照样认", () => {
    const options = { intentId: "L", oid: 77, size: "0.038", requested: "0.041" };

    expect(liveFeeSettlements(receipt(1, options)).fills.get(2)).toMatchObject({
      requestedSize: "0.041",
    });
    expect(
      liveFeeSettlements(receipt(1, { ...options, lifecycle: true })).fills.get(2),
    ).toMatchObject({ requestedSize: "0.041" });
  });

  it("只减仓的平仓回执：那笔交易按平仓成交的实收修正手续费与净盈亏；没对账前不修正", () => {
    const closing = receipt(1, {
      intentId: "X",
      oid: 90,
      size: "0.04",
      reduceOnly: true,
      fill: { action: "close", side: "sell" },
      // 开仓那笔已对过账（1.5 / 0.8），平仓这笔暂记 0
      trade: trade({ hlFee: "1.5", builderFee: "0.8", netPnl: "37.5" }),
    });
    const reconciled: SequencedEvent = {
      seq: 4,
      event: {
        kind: "fee_reconciled",
        time: T + 20_000,
        intentId: "X",
        oid: 90,
        size: "0.04",
        hlFee: "1.6",
        builderFee: "0.9",
      },
    };

    expect([...liveFeeSettlements(closing).trades]).toEqual([]);
    expect([...liveFeeSettlements([...closing, reconciled]).trades]).toEqual([
      [3, { hlFee: "3.1", builderFee: "1.7", netPnl: "35" }],
    ]);
  });

  it("反手（不是只减仓的开仓单平掉旧仓再开新仓）：对账的差额账本记在新仓位上，平掉的那笔交易不修正", () => {
    const reversal = receipt(1, {
      intentId: "S",
      oid: 91,
      size: "0.06",
      fill: { action: "open", side: "sell" },
      trade: trade({ exitOrderId: "S" }),
    });
    const reconciled: SequencedEvent = {
      seq: 4,
      event: {
        kind: "fee_reconciled",
        time: T + 20_000,
        intentId: "S",
        oid: 91,
        size: "0.06",
        hlFee: "2.4",
        builderFee: "1.3",
      },
    };

    const settled = liveFeeSettlements([...reversal, reconciled]);

    expect(settled.fills.get(2)).toMatchObject({ hlFee: "2.4", provisional: false });
    expect([...settled.trades]).toEqual([]);
  });
});
