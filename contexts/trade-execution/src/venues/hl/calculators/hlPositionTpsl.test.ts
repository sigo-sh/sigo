import { describe, expect, it } from "vitest";

import type { HlPositionTpslIntent } from "../protocol/hlPositionTpslProtocol";
import {
  quotePositionTpsl,
  replacedOrdersOf,
  replacedToCancel,
  type PositionTpslOpenOrder,
} from "./hlPositionTpsl";

// 数值取自 testnet 实测（docs/spikes/hl-modify-trailing-tpsl/FINDINGS.md）：ETH perp（asset 4、szDecimals 4）mark 2237.1、多仓 0.0112。

const MARKET = { assetId: 4, szDecimals: 4, markPx: "2237.1" };
const LONG = { absSize: "0.0112", exitSide: "sell" as const, entryPx: "2236.9" };
const SHORT = { absSize: "0.0112", exitSide: "buy" as const, entryPx: "2236.9" };

const INTENT: HlPositionTpslIntent = {
  venue: "hl",
  network: "testnet",
  account: "0xabc",
  action: "position_tpsl",
  coin: "ETH",
  asset: 4,
  label: "ETH",
  side: "sell",
  tpTriggerPx: null,
  sl: null,
  replaces: [],
};

const ASOF = "2026-10-31T11:20:00.000Z";

describe("quotePositionTpsl", () => {
  it("多仓 tp + 固定 sl：positionTpsl 两腿 size 0、reduce-only、10% 保护价按平仓方向取整", () => {
    const result = quotePositionTpsl(
      { ...INTENT, tpTriggerPx: "2460.6", sl: { kind: "trigger", triggerPx: "2013.2" } },
      MARKET,
      LONG,
      ASOF,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.wire.legs).toEqual([
      {
        slot: "tp",
        isBuy: false,
        px: "2214.6",
        sz: "0",
        reduceOnly: true,
        type: { trigger: { isMarket: true, triggerPx: "2460.6", tpsl: "tp" } },
      },
      {
        slot: "sl",
        isBuy: false,
        px: "1811.9",
        sz: "0",
        reduceOnly: true,
        type: { trigger: { isMarket: true, triggerPx: "2013.2", tpsl: "sl" } },
      },
    ]);
    expect(result.wire.trailing).toBeNull();
    expect(result.quote).toMatchObject({
      markPx: "2237.1",
      positionSize: "0.0112",
      tpTriggerPx: "2460.6",
      slTriggerPx: "2013.2",
    });
  });

  it("trailing sl：|仓位| 全量、平仓方向、pct 带 % 后缀 4 位小数（实测 wire）", () => {
    const result = quotePositionTpsl(
      {
        ...INTENT,
        sl: { kind: "trailing", retracement: { kind: "pct", value: "5" }, activationPx: "2349" },
      },
      MARKET,
      LONG,
      ASOF,
    );
    expect(result.ok && result.wire).toEqual({
      asset: 4,
      legs: [],
      trailing: {
        asset: 4,
        isBuy: false,
        sz: "0.0112",
        reduceOnly: true,
        retracement: { pct: "5.0000%" },
        activationPx: "2349",
      },
    });
  });

  it("空仓 trailing 按买入平仓、px 回撤裸串", () => {
    const result = quotePositionTpsl(
      {
        ...INTENT,
        side: "buy",
        sl: { kind: "trailing", retracement: { kind: "px", value: "44.74" }, activationPx: null },
      },
      MARKET,
      SHORT,
      ASOF,
    );
    expect(result.ok && result.wire.trailing).toMatchObject({
      isBuy: true,
      retracement: { px: "44.74" },
      activationPx: null,
    });
  });

  it("触发价在会立即成交的一侧（实测 HL 不拒、直接平掉）→ price_would_cross", () => {
    expect(quotePositionTpsl({ ...INTENT, tpTriggerPx: "2170" }, MARKET, LONG, ASOF)).toMatchObject(
      {
        ok: false,
        error: "price_would_cross",
      },
    );
    expect(
      quotePositionTpsl(
        { ...INTENT, side: "buy", sl: { kind: "trigger", triggerPx: "2200" } },
        MARKET,
        SHORT,
        ASOF,
      ),
    ).toMatchObject({ ok: false, error: "price_would_cross" });
  });

  it("激活价已越过（多仓 ≤ mark，实测即立即激活）→ price_would_cross，让模型省略", () => {
    const result = quotePositionTpsl(
      {
        ...INTENT,
        sl: { kind: "trailing", retracement: { kind: "pct", value: "5" }, activationPx: "2125.2" },
      },
      MARKET,
      LONG,
      ASOF,
    );
    expect(result).toMatchObject({ ok: false, error: "price_would_cross" });
  });

  it("仓位没了 / 方向翻了 → no_position", () => {
    expect(
      quotePositionTpsl({ ...INTENT, tpTriggerPx: "2460.6" }, MARKET, null, ASOF),
    ).toMatchObject({ ok: false, error: "no_position" });
    expect(
      quotePositionTpsl({ ...INTENT, tpTriggerPx: "2460.6" }, MARKET, SHORT, ASOF),
    ).toMatchObject({ ok: false, error: "no_position" });
  });

  it("pct 超过 4 位小数 → invalid_input（wire 只能表达 4 位）", () => {
    const result = quotePositionTpsl(
      {
        ...INTENT,
        sl: {
          kind: "trailing",
          retracement: { kind: "pct", value: "1.23456" },
          activationPx: null,
        },
      },
      MARKET,
      LONG,
      ASOF,
    );
    expect(result).toMatchObject({ ok: false, error: "invalid_input" });
  });
});

const order = (patch: Partial<PositionTpslOpenOrder>): PositionTpslOpenOrder => ({
  oid: 1,
  coin: "ETH",
  orderType: "Take Profit Market",
  sz: "0.0",
  reduceOnly: true,
  isPositionTpsl: true,
  triggerPx: "2460.6",
  ...patch,
});

describe("replacedOrdersOf", () => {
  // 实测挂单形状：整仓 TP/SL 是 sz "0.0" + isPositionTpsl；固定数量的 positionTpsl 读回 isPositionTpsl false
  const OPEN = [
    order({ oid: 30, orderType: "Take Profit Market", triggerPx: "2505.3" }),
    order({ oid: 10, orderType: "Take Profit Market" }),
    order({ oid: 20, orderType: "Stop Market", triggerPx: "2013.2" }),
    order({ oid: 40, orderType: "Take Profit Market", sz: "0.0112", isPositionTpsl: false }),
    order({
      oid: 50,
      orderType: "Trailing Stop Market",
      sz: "0.0112",
      isPositionTpsl: false,
      triggerPx: "0.0",
    }),
    order({
      oid: 60,
      orderType: "Trailing Stop Market",
      sz: "0.0112",
      isPositionTpsl: false,
      reduceOnly: false,
    }),
    order({ oid: 70, coin: "BTC" }),
  ];

  it("设 tp：只换该币整仓 TP（重复的也全换），按 oid 升序", () => {
    expect(replacedOrdersOf(OPEN, "ETH", { tp: true, sl: false }).map((o) => o.oid)).toEqual([
      10, 30,
    ]);
  });

  it("设 sl：整仓 SL + reduce-only trailing（未激活的 triggerPx 记 null）；开仓 trailing / 固定数量单不动", () => {
    expect(replacedOrdersOf(OPEN, "ETH", { tp: false, sl: true })).toEqual([
      { oid: 20, slot: "sl", orderType: "Stop Market", triggerPx: "2013.2" },
      { oid: 50, slot: "sl", orderType: "Trailing Stop Market", triggerPx: null },
    ]);
  });

  it("先下新的：只撤新单挂上了的那个槽位", () => {
    const replaces = replacedOrdersOf(OPEN, "ETH", { tp: true, sl: true });
    expect(replacedToCancel(replaces, new Set(["sl"])).map((o) => o.oid)).toEqual([20, 50]);
  });
});
