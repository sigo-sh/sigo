import { describe, expect, it } from "vitest";

import type { StoredPosition } from "../ledger/ledgerSnapshot";
import { emptyLiveLedger, type LiveOrder } from "./ledger";
import type { LivePlannedWrite } from "./planner";
import { isLiveIdle, type LiveBar, type LiveState } from "./state";

const position: StoredPosition = {
  entryId: "L",
  direction: "long",
  size: "0.01",
  entryTime: 0,
  entryPrice: "80000",
  entryHlFee: "0.36",
  entryBuilderFee: "0.04",
  entryReason: null,
  funding: "0",
  lowest: "80000",
  highest: "80000",
};

const order = (role: LiveOrder["role"]): LiveOrder => ({
  intentId: "L",
  role,
  oid: 5,
  cloid: "c5",
});

const write: LivePlannedWrite = {
  intentId: "L",
  reason: null,
  request: {
    deploymentId: "d",
    key: { barOpenTime: 0, seq: 0 },
    override: { coin: "BTC", leverage: 3, maxOrderNotionalUsd: "3000" },
    action: {
      kind: "order",
      coin: "BTC",
      side: "buy",
      size: "0.01",
      type: "ioc",
      limitPx: null,
      reduceOnly: false,
    },
  },
};

const pending: LiveBar = {
  candle: { time: 0, open: "1", high: "1", low: "1", close: "1", volume: "0" },
  intents: [],
  intentIndex: 0,
  writes: [write],
  writeIndex: 0,
  nextSeq: 1,
  denied: false,
  phase: "orders",
  error: null,
  uncertain: false,
};

const idle: LiveState = { ledger: emptyLiveLedger("1000"), pending: null };

describe("isLiveIdle：空闲的实盘部署不做分钟对账（SIGLA-2269）", () => {
  it("账本空仓、没有挂单、没有没查清的写、收盘那一步走完了、没有偏差：空闲", () => {
    expect(isLiveIdle(idle)).toBe(true);
    expect(isLiveIdle({ ...idle, unknownWrites: [], manualFills: [], rejections: 2 })).toBe(true);
  });

  it.each<[string, LiveState]>([
    ["有仓位", { ...idle, ledger: { ...idle.ledger, position } }],
    ["有未成交的开仓单", { ...idle, ledger: { ...idle.ledger, orders: [order("entry")] } }],
    ["有离场单", { ...idle, ledger: { ...idle.ledger, orders: [order("sl")] } }],
    [
      "仓位级止盈止损还没认领到 oid",
      { ...idle, ledger: { ...idle.ledger, unclaimedTpsl: { tp: null, sl: "bracket" } } },
    ],
    [
      "撤过单、还没经分钟对账核对仓位（撤之前可能部分成交）",
      { ...idle, ledger: { ...idle.ledger, cancelsUnchecked: true } },
    ],
    ["有没查清的写", { ...idle, unknownWrites: [{ write, cloid: "c9", time: 0 }] }],
    ["收盘那一步还没走完", { ...idle, pending }],
    [
      "报过的偏差还没清掉（每 5 分钟核对一次）",
      { ...idle, drift: { actual: "0.01", checkedAt: 0, reported: true } },
    ],
    [
      "看到了偏差、等下一分钟确认",
      { ...idle, drift: { actual: "0.01", checkedAt: 0, reported: false } },
    ],
  ])("%s：不空闲", (_, state) => {
    expect(isLiveIdle(state)).toBe(false);
  });
});
