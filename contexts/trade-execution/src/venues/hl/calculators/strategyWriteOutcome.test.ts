import { describe, expect, it } from "vitest";

import type { Delegation } from "../../../domain/entities/delegation";
import type { HlCancelResult } from "../protocol/hlCancelProtocol";
import type { HlOrderQuote, HlOrderResult } from "../protocol/hlOrderProtocol";
import type {
  HlLeverageQuote,
  HlLeverageResult,
  HlPositionSettingsErrorCode,
} from "../protocol/hlPositionSettingsProtocol";
import type { HlPositionTpslQuote, HlPositionTpslResult } from "../protocol/hlPositionTpslProtocol";
import {
  liveCancelOutcomeOf,
  liveDelegationOf,
  liveExitOutcomeOf,
  liveOrderOutcomeOf,
  liveSettingOutcomeOf,
} from "./strategyWriteOutcome";

// 写管线结果 → strategy 的实盘写回执（SIGLA-2041，契约见 docs/strategy/m2-bot-seam.md §2）：HL 收下 / 成交 / 挂上照实回；HL 拒了
// 回 rejected；发出去了却查不清回 unknown（strategy 立即暂停部署）；没发出去的（闸拒、委托不在、读不到行情）一律 denied 带原因。

const QUOTE: HlOrderQuote = {
  asOf: "2026-11-13T08:00:00.000Z",
  markPx: "100",
  price: "101",
  size: "0.5",
  notionalUsd: "50",
  adverseDeviationPct: "1",
  leverage: 3,
  maxSize: null,
  tpTriggerPx: null,
  slTriggerPx: null,
};

/** 这笔写不分腿的单号（部署 + 幂等键派生）。 */
const MAIN = "0xmain";

const failed = (error: string, cloid: string | null = "0xc1"): HlOrderResult =>
  ({ ok: false, error, cloid, quote: QUOTE, message: "m" }) as HlOrderResult;

describe("liveOrderOutcomeOf：下单", () => {
  it("全部成交 → filled；成交量不足下单量 → partially_filled", () => {
    const filled = (filledSize: string): HlOrderResult => ({
      ok: true,
      status: "filled",
      oid: 7,
      cloid: "0xc1",
      filledSize,
      avgPx: "100.5",
      quote: QUOTE,
      message: "m",
    });
    expect(liveOrderOutcomeOf(filled("0.5"), MAIN)).toEqual({
      status: "filled",
      cloid: "0xc1",
      oid: 7,
      filledSize: "0.5",
      avgPx: "100.5",
    });
    expect(liveOrderOutcomeOf(filled("0.2"), MAIN)).toEqual({
      status: "partially_filled",
      cloid: "0xc1",
      oid: 7,
      filledSize: "0.2",
      avgPx: "100.5",
    });
  });

  it("按 cloid 回读才查到的成交没有均价 → unknown（strategy 按 cloid 查单、按 oid 从成交明细记账）", () => {
    const result: HlOrderResult = {
      ok: true,
      status: "filled",
      oid: 7,
      cloid: "0xc1",
      filledSize: "0.5",
      avgPx: null,
      quote: QUOTE,
      message: "m",
    };
    expect(liveOrderOutcomeOf(result, MAIN)).toEqual({ status: "unknown", cloid: "0xc1" });
  });

  it("挂上 → resting", () => {
    const result: HlOrderResult = {
      ok: true,
      status: "resting",
      oid: 8,
      cloid: "0xc1",
      quote: QUOTE,
      message: "m",
    };
    expect(liveOrderOutcomeOf(result, MAIN)).toEqual({ status: "resting", cloid: "0xc1", oid: 8 });
  });

  it.each(["insufficient_margin", "no_immediate_match", "order_rejected", "delegation_invalid"])(
    "HL 拒了（%s）→ rejected，原因给分类码",
    (error) => {
      expect(liveOrderOutcomeOf(failed(error), MAIN)).toEqual({
        status: "rejected",
        cloid: "0xc1",
        reason: error,
      });
    },
  );

  it("发出去了查不清 → unknown", () => {
    expect(liveOrderOutcomeOf(failed("submission_unresolved"), MAIN)).toEqual({
      status: "unknown",
      cloid: "0xc1",
    });
  });

  it("执行被驱逐打断、deadline 也没回读出结论（interrupted）→ unknown（可能已经到了 HL），带主单号", () => {
    const interrupted = {
      ok: false,
      error: "interrupted",
      message: "m",
    } as unknown as HlOrderResult;
    expect(liveOrderOutcomeOf(interrupted, MAIN)).toEqual({ status: "unknown", cloid: MAIN });
  });

  it.each([
    "kill_switch",
    "delegation_required",
    "price_moved",
    "internal",
    "connector_unavailable",
  ])("没发出去（%s）→ denied", (error) => {
    expect(liveOrderOutcomeOf(failed(error, null), MAIN)).toEqual({
      status: "denied",
      reasons: [error],
    });
  });
});

const TPSL_QUOTE: HlPositionTpslQuote = {
  asOf: "2026-11-13T08:00:00.000Z",
  markPx: "100",
  entryPx: "99",
  positionSize: "0.5",
  tpTriggerPx: "110",
  slTriggerPx: "95",
  activationPx: null,
};
const CLOIDS = { tp: "0xtp", sl: "0xsl", main: "0xmain" } as const;

describe("liveExitOutcomeOf：仓位级止盈止损 / 追踪止损", () => {
  it("两腿都挂上且都回读到 oid → applied 带两张单", () => {
    const result: HlPositionTpslResult = {
      ok: true,
      legs: [
        { slot: "tp", kind: "trigger", status: "placed", oid: 1, hlMessage: null },
        { slot: "sl", kind: "trigger", status: "placed", oid: 2, hlMessage: null },
      ],
      replaced: [],
      quote: TPSL_QUOTE,
      message: "m",
    };
    expect(liveExitOutcomeOf(result, CLOIDS)).toEqual({
      status: "applied",
      orders: [
        { oid: 1, cloid: "0xtp", role: "tp" },
        { oid: 2, cloid: "0xsl", role: "sl" },
      ],
    });
  });

  it("触发腿有没回读到 oid 的 → 触发腿都不报（strategy 分钟对账认领）", () => {
    const result: HlPositionTpslResult = {
      ok: true,
      legs: [
        { slot: "tp", kind: "trigger", status: "placed", oid: 1, hlMessage: null },
        { slot: "sl", kind: "trigger", status: "placed", oid: null, hlMessage: null },
      ],
      replaced: [],
      quote: TPSL_QUOTE,
      message: "m",
    };
    expect(liveExitOutcomeOf(result, CLOIDS)).toEqual({ status: "applied", orders: [] });
  });

  it("只挂上了一部分（止损腿被拒 / 查不清）→ unknown：保护不全，strategy 暂停部署让所有者看过", () => {
    const result: HlPositionTpslResult = {
      ok: true,
      legs: [
        { slot: "tp", kind: "trigger", status: "placed", oid: 1, hlMessage: null },
        {
          slot: "sl",
          kind: "trigger",
          status: "rejected",
          oid: null,
          hlMessage: "Order has invalid price.",
        },
      ],
      replaced: [],
      quote: TPSL_QUOTE,
      message: "m",
    };
    expect(liveExitOutcomeOf(result, CLOIDS)).toEqual({ status: "unknown", cloid: "0xsl" });
  });

  it("追踪止损挂上 → applied 带 trailing 单（协议没有 cloid）", () => {
    const result: HlPositionTpslResult = {
      ok: true,
      legs: [{ slot: "sl", kind: "trailing", status: "placed", oid: 9, hlMessage: null }],
      replaced: [],
      quote: TPSL_QUOTE,
      message: "m",
    };
    expect(liveExitOutcomeOf(result, CLOIDS)).toEqual({
      status: "applied",
      orders: [{ oid: 9, cloid: null, role: "trailing" }],
    });
  });

  it("HL 全拒 → rejected；查不清 → unknown（带第一条腿的 cloid）；没发出去 → denied", () => {
    const fail = (error: string): HlPositionTpslResult =>
      ({
        ok: false,
        error,
        legs: null,
        replaced: null,
        quote: null,
        message: "m",
      }) as HlPositionTpslResult;
    expect(liveExitOutcomeOf(fail("order_rejected"), CLOIDS)).toEqual({
      status: "rejected",
      cloid: null,
      reason: "order_rejected",
    });
    expect(liveExitOutcomeOf(fail("submission_unresolved"), CLOIDS)).toEqual({
      status: "unknown",
      cloid: "0xtp",
    });
    expect(
      liveExitOutcomeOf(fail("submission_unresolved"), { tp: null, sl: null, main: "0xmain" }),
    ).toEqual({ status: "unknown", cloid: "0xmain" });
    expect(liveExitOutcomeOf(fail("no_position"), CLOIDS)).toEqual({
      status: "denied",
      reasons: ["no_position"],
    });
  });
});

describe("liveSettingOutcomeOf：调杠杆（SIGLA-2042）", () => {
  const quote: HlLeverageQuote = {
    asOf: "2026-11-13T08:00:00.000Z",
    markPx: "100",
    maxLeverage: 40,
    currentLeverage: 3,
    currentMarginMode: "isolated",
    positionSize: null,
  };
  const fail = (error: HlPositionSettingsErrorCode): HlLeverageResult => ({
    ok: false,
    error,
    quote: null,
    message: "m",
  });

  it("HL 回 ok → applied；HL 拒 → rejected；预检不过 / 闸拒 → denied", () => {
    const ok: HlLeverageResult = {
      ok: true,
      quote,
      leverage: 3,
      marginMode: "isolated",
      message: "m",
    };
    expect(liveSettingOutcomeOf(ok, MAIN)).toEqual({ status: "applied" });
    expect(liveSettingOutcomeOf(fail("order_rejected"), MAIN)).toEqual({
      status: "rejected",
      cloid: null,
      reason: "order_rejected",
    });
    expect(liveSettingOutcomeOf(fail("margin_mode_locked"), MAIN)).toEqual({
      status: "denied",
      reasons: ["margin_mode_locked"],
    });
  });
});

describe("liveCancelOutcomeOf：撤单", () => {
  it("HL 受理了撤单 → applied（撤前的成交由 strategy 分钟对账补记）", () => {
    const result: HlCancelResult = {
      ok: true,
      targets: [{ kind: "order", id: 1, status: "filled", filledSize: "0.5", hlStatus: "filled" }],
      message: "m",
    };
    expect(liveCancelOutcomeOf(result, MAIN)).toEqual({ status: "applied" });
  });

  it("HL 拒了 → rejected；没发出去 → denied", () => {
    const fail = (error: string): HlCancelResult =>
      ({ ok: false, error, targets: null, message: "m" }) as HlCancelResult;
    expect(liveCancelOutcomeOf(fail("order_rejected"), MAIN)).toEqual({
      status: "rejected",
      cloid: null,
      reason: "order_rejected",
    });
    expect(liveCancelOutcomeOf(fail("kill_switch"), MAIN)).toEqual({
      status: "denied",
      reasons: ["kill_switch"],
    });
  });
});

const delegation = (overrides: Partial<Delegation>): Delegation => ({
  id: "d1",
  venue: "hl",
  network: "testnet",
  principal: "0xmaster",
  delegateAddress: "0xagent",
  scope: "l1_actions",
  validUntil: 10_000,
  status: "active",
  endReason: null,
  createdAt: "2026-11-13T00:00:00.000Z",
  updatedAt: "2026-11-13T00:00:00.000Z",
  activatedAt: "2026-11-13T00:00:00.000Z",
  lastSubmitFailure: null,
  ...overrides,
});

describe("liveDelegationOf：给 strategy 的委托状态", () => {
  it("在用 → active + 到期时刻 + 签名委托", () => {
    const active = delegation({});
    expect(liveDelegationOf([active], 1_000)).toEqual({
      status: "active",
      validUntil: 10_000,
      signing: active,
    });
  });

  it("在用的同时有续签在途 → rotating（旧 key 暂停签名）", () => {
    const active = delegation({});
    const renewal = delegation({ id: "d2", status: "submitted", validUntil: 20_000 });
    expect(liveDelegationOf([active, renewal], 1_000)).toEqual({
      status: "rotating",
      validUntil: 10_000,
      signing: active,
    });
  });

  it("没有在用的（首次开通在途 / 已到期 / 已撤销）→ inactive", () => {
    expect(liveDelegationOf([delegation({ status: "submitted" })], 1_000)).toEqual({
      status: "inactive",
      validUntil: null,
      signing: null,
    });
    expect(liveDelegationOf([delegation({})], 10_000)).toEqual({
      status: "inactive",
      validUntil: null,
      signing: null,
    });
    expect(liveDelegationOf([], 1_000)).toEqual({
      status: "inactive",
      validUntil: null,
      signing: null,
    });
  });
});
