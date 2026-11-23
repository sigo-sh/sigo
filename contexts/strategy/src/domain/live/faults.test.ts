import { describe, expect, it } from "vitest";

import type { LiveAccountFill } from "./account";
import { faultPauseReason, lookupCloid, nextRejectionCount, resolveUnknownWrite } from "./faults";
import { emptyLiveLedger, LiveLedger } from "./ledger";
import type { LivePlannedWrite } from "./planner";
import type { LiveState, LiveUnknownWrite } from "./state";
import type { LiveWriteOutcome } from "./write";

describe("nextRejectionCount：连续被拒计数（SIGLA-2049）", () => {
  it.each<[string, LiveWriteOutcome, number]>([
    ["风控闸拒", { status: "denied", reasons: ["max_order_notional"] }, 3],
    ["HL 拒", { status: "rejected", cloid: "c", reason: "Insufficient margin" }, 3],
    ["成交", { status: "filled", cloid: "c", oid: 1, filledSize: "1", avgPx: "1" }, 0],
    [
      "部分成交",
      { status: "partially_filled", cloid: "c", oid: 1, filledSize: "1", avgPx: "1" },
      0,
    ],
    ["挂上", { status: "resting", cloid: "c", oid: 1 }, 0],
    ["撤单 / 挂离场单成功", { status: "applied" }, 0],
    ["结果不明（另行暂停）", { status: "unknown", cloid: "c" }, 2],
    // 续签刚交 HL、链上还没确认，旧 key 签不了：短暂窗口，下一根照常重试，不算被拒（SIGLA-2041）
    ["委托轮换中被拒（不计）", { status: "denied", reasons: ["delegation_rotating"] }, 2],
    // 所有者刚拉下 kill switch：这根接着就会按 kill switch 暂停，不该先因连拒暂停（SIGLA-2051）
    ["kill switch 拉下被拒（不计）", { status: "denied", reasons: ["kill_switch"] }, 2],
  ])("%s：前面连续被拒 2 次 → %s", (_, outcome, expected) => {
    expect(nextRejectionCount(2, outcome)).toBe(expected);
  });
});

/** 收盘发出的一笔开仓（限价或市价）。 */
function entryWrite(type: "ioc" | "gtc"): LivePlannedWrite {
  return {
    intentId: "L",
    reason: null,
    request: {
      deploymentId: "d",
      key: { barOpenTime: 0, seq: 0 },
      override: { coin: "ETH", leverage: 3, maxOrderNotionalUsd: "3000" },
      action: {
        kind: "order",
        coin: "ETH",
        side: "buy",
        size: "0.5",
        type,
        limitPx: type === "gtc" ? "100" : null,
        reduceOnly: false,
      },
    },
  };
}

const unknownEntry = (type: "ioc" | "gtc"): LiveUnknownWrite => ({
  write: entryWrite(type),
  cloid: "0xcl",
  time: 1_000,
});

const fill = (overrides: Partial<LiveAccountFill>): LiveAccountFill => ({
  tid: 1,
  oid: 77,
  coin: "ETH",
  px: "100",
  sz: "0.5",
  side: "buy",
  time: 1_500,
  fee: "0.02",
  builderFee: "0",
  ...overrides,
});

describe("lookupCloid：结果不明的那笔能不能按 cloid 向 HL 查（SIGLA-2049）", () => {
  it("下单能查；追踪止损协议不带 cloid（HL `trailingStop` 没有 cloid 字段），不查", () => {
    const trailing: LiveUnknownWrite = {
      write: {
        intentId: "T",
        reason: null,
        request: {
          deploymentId: "d",
          key: { barOpenTime: 0, seq: 1 },
          override: { coin: "ETH", leverage: 3, maxOrderNotionalUsd: "3000" },
          action: { kind: "trailing_stop", coin: "ETH", retracementPx: "2", activationPx: null },
        },
      },
      cloid: "0xtr",
      time: 1_000,
    };

    expect(lookupCloid(unknownEntry("ioc"))).toBe("0xcl");
    expect(lookupCloid(trailing)).toBeNull();
  });
});

describe("resolveUnknownWrite：结果不明的那笔按 HL orderStatus 查清后记账（SIGLA-2049）", () => {
  it("还挂着：记成本部署的挂单（带原始数量，之后的成交按 oid 记账）", () => {
    const ledger = new LiveLedger(emptyLiveLedger("1000"));

    const result = resolveUnknownWrite(ledger, {
      unknown: unknownEntry("gtc"),
      status: { oid: 77, status: "open" },
      manualFills: [],
      now: 61_000,
    });

    expect(result).toMatchObject({ resolved: true });
    expect(ledger.snapshot().orders).toEqual([
      { intentId: "L", role: "entry", oid: 77, cloid: "0xcl", size: "0.5" },
    ]);
  });

  it("已成交：之前当成手动成交攒下的、属于它的成交改按这张单记账，剩下的手动成交原样留着", () => {
    const ledger = new LiveLedger(emptyLiveLedger("1000"));
    const other = fill({ tid: 2, oid: 999 });

    const result = resolveUnknownWrite(ledger, {
      unknown: unknownEntry("ioc"),
      status: { oid: 77, status: "filled" },
      manualFills: [fill({}), other],
      now: 61_000,
    });

    expect(result).toMatchObject({ resolved: true, manualFills: [other] });
    expect(ledger.snapshot()).toMatchObject({
      orders: [],
      position: { entryId: "L", size: "0.5", entryPrice: "100" },
      fees: "0.02",
    });
    expect(result.resolved && result.events).toMatchObject([
      { kind: "unknown_resolved", cloid: "0xcl", status: "filled" },
      { kind: "fill", fill: { orderId: "L", action: "open" } },
    ]);
  });

  it("HL 查不到：发出去不到一分钟先等；过了一分钟算没到 HL，什么都不记", () => {
    const ledger = new LiveLedger(emptyLiveLedger("1000"));
    const input = { unknown: unknownEntry("ioc"), status: null, manualFills: [] };

    expect(resolveUnknownWrite(ledger, { ...input, now: 30_000 })).toEqual({ resolved: false });
    expect(resolveUnknownWrite(ledger, { ...input, now: 61_000 })).toMatchObject({
      resolved: true,
      events: [{ kind: "unknown_resolved", status: "missing" }],
    });
    expect(ledger.snapshot()).toEqual(emptyLiveLedger("1000"));
  });
});

describe("faultPauseReason：kill switch 的先后（SIGLA-2051）", () => {
  const state = emptyLiveLedger("1000");
  const live = (extra: Partial<LiveState> = {}): LiveState =>
    ({ ledger: state, pending: null, ...extra }) as unknown as LiveState;

  it("kill switch 拉下就暂停；委托失效、结果不明、仓位偏差在它前面（恢复时还要先查清 / 二选一）", () => {
    expect(faultPauseReason(0, live(), { killSwitch: true })).toBe("kill_switch");
    expect(faultPauseReason(0, live(), { killSwitch: true, delegation: "revoked" })).toBe(
      "delegation_revoked",
    );
    expect(faultPauseReason(0, live(), { killSwitch: true, unknownSeen: true })).toBe("unknown");
    expect(
      faultPauseReason(0, live({ drift: { reported: true } } as unknown as Partial<LiveState>), {
        killSwitch: true,
      }),
    ).toBe("drift");
  });
});
