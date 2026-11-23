import { describe, expect, it } from "vitest";

import type { StoredPosition } from "../ledger/ledgerSnapshot";
import type { ExitIntent } from "../signal/dsl";
import type { MarketSpec } from "../value-objects/marketData";
import { ensureLiveExitOrders } from "./exits";
import { LIVE_FLOOR_STOP_ID, nextFloorStop } from "./floor";
import { emptyLiveLedger, LiveLedger, type LiveLedgerSnapshot } from "./ledger";

// 实盘保底止损（SIGLA-2270，2026-11-12 大佬确认）：保底价 = 部署权益回撤到「回撤上限」（相对运行以来最高权益）的那个价，只在
// 开仓、加减仓时重算；并进仓位级止损（positionTpsl 的 SL），和脚本止损取离现价近的。期望值手算。

const market: MarketSpec = { coin: "ETH", szDecimals: 3, maxLeverage: 20, marginTiers: [] };
const position = (
  direction: "long" | "short",
  extra: Partial<StoredPosition> = {},
): StoredPosition => ({
  entryId: "L",
  direction,
  size: "10",
  entryPrice: "100",
  entryTime: 1,
  entryHlFee: "0.5",
  entryBuilderFee: "0",
  entryReason: null,
  funding: "0",
  lowest: "100",
  highest: "100",
  ...extra,
});
/** 初始资金 1000、开仓费 0.5：开仓价处的权益 999.5。 */
const ledger = (extra: Partial<LiveLedgerSnapshot> = {}): LiveLedgerSnapshot => ({
  ...emptyLiveLedger("1000"),
  fees: "0.5",
  ...extra,
});
const exit = (id: string, extra: Partial<ExitIntent> = {}): ExitIntent => ({
  kind: "exit",
  id,
  fromEntry: "L",
  stop: null,
  limit: null,
  trailOffset: null,
  trailPrice: null,
  reason: null,
  ...extra,
});
const cap = { peakEquity: "1000", maxDrawdownPct: "30" };

describe("nextFloorStop：保底价只在开仓、加减仓时按此刻的最高权益与回撤上限重算", () => {
  it("多仓：权益 999.5 − 10 ×（100 − p）= 1000 × 70% → p = 70.05", () => {
    const current = new LiveLedger(ledger({ position: position("long") }));
    expect(nextFloorStop(undefined, current, cap)).toEqual({
      entryTime: 1,
      size: "10",
      price: "70.05",
    });
  });

  it("空仓位方向相反：p = 129.95", () => {
    const current = new LiveLedger(ledger({ position: position("short") }));
    expect(nextFloorStop(undefined, current, cap)?.price).toBe("129.95");
  });

  it("仓位没变：最高权益涨了也沿用原保底价（不重挂）", () => {
    const current = new LiveLedger(ledger({ position: position("long") }));
    const previous = { entryTime: 1, size: "10", price: "70.05" };
    expect(nextFloorStop(previous, current, { ...cap, peakEquity: "1100" })).toBe(previous);
  });

  it("加仓：按此刻的最高权益重算（1100 × 70% = 770 → p = 77.05）", () => {
    const current = new LiveLedger(ledger({ position: position("long") }));
    const previous = { entryTime: 1, size: "5", price: "40.1" };
    expect(nextFloorStop(previous, current, { ...cap, peakEquity: "1100" })).toEqual({
      entryTime: 1,
      size: "10",
      price: "77.05",
    });
  });

  it("算出来 ≤ 0（低杠杆、上限很宽）或开仓时已在线下：没有保底价；空仓：没有保底止损", () => {
    const wide = new LiveLedger(ledger({ position: position("long", { size: "5" }) }));
    expect(nextFloorStop(undefined, wide, { ...cap, maxDrawdownPct: "90" })?.price).toBeNull();
    const under = new LiveLedger(ledger({ position: position("long") }));
    expect(
      nextFloorStop(undefined, under, { peakEquity: "2000", maxDrawdownPct: "30" })?.price,
    ).toBeNull();
    expect(nextFloorStop(undefined, new LiveLedger(ledger()), cap)).toBeNull();
  });
});

describe("ensureLiveExitOrders：保底价并进仓位级止损，和脚本止损取离现价近的", () => {
  it("脚本没声明离场：只挂保底止损，止损归属保底止损", () => {
    const ensured = ensureLiveExitOrders(ledger({ position: position("long") }), market, "70.05");
    expect(ensured.actions).toEqual([
      expect.objectContaining({
        action: { kind: "position_tpsl", coin: "ETH", tpTriggerPx: null, slTriggerPx: "70.05" },
        roles: { tp: null, sl: LIVE_FLOOR_STOP_ID, trailing: null },
      }),
    ]);
  });

  it("脚本止损更近（多仓更高）：挂脚本的，止损归属脚本声明", () => {
    const ensured = ensureLiveExitOrders(
      ledger({ position: position("long"), exits: [exit("S", { stop: 95 })] }),
      market,
      "70.05",
    );
    expect(ensured.actions[0]).toMatchObject({
      action: { slTriggerPx: "95" },
      roles: { sl: "S" },
    });
  });

  it("保底更近：止损换成保底价，止盈照挂脚本的", () => {
    const ensured = ensureLiveExitOrders(
      ledger({ position: position("long"), exits: [exit("S", { stop: 60, limit: 120 })] }),
      market,
      "70.05",
    );
    expect(ensured.actions[0]).toMatchObject({
      action: { slTriggerPx: "70.05", tpTriggerPx: "120" },
      roles: { tp: "S", sl: LIVE_FLOOR_STOP_ID },
    });
  });

  it("保底价往现价方向取整（宁可早一点触发、不越过上限）：多仓向上、空仓向下，到 5 位有效数字", () => {
    const long = ensureLiveExitOrders(ledger({ position: position("long") }), market, "70.0512");
    expect(long.actions[0]).toMatchObject({ action: { slTriggerPx: "70.052" } });
    const short = ensureLiveExitOrders(ledger({ position: position("short") }), market, "129.9512");
    expect(short.actions[0]).toMatchObject({ action: { slTriggerPx: "129.95" } });
  });

  it("空仓位：离现价近 = 更低，脚本止损 105 比保底 129.95 近", () => {
    const ensured = ensureLiveExitOrders(
      ledger({ position: position("short"), exits: [exit("S", { stop: 105 })] }),
      market,
      "129.95",
    );
    expect(ensured.actions[0]).toMatchObject({
      action: { slTriggerPx: "105" },
      roles: { sl: "S" },
    });
  });
});
