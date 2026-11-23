/**
 * SIGLA-97 —— 预估强平价的 `totalNtlPos` 取**盘口 walk 的 clearing price**。
 *
 * 期望值不是抄屏幕数字，是把官方 bundle 的 `walk` + `solve` 逐行转写成 float oracle 后算出来的
 * （反混淆出处见 `.scratch/sigla-66-liquidation-estimator/FINDINGS.md`；本轮从
 * `main.804cf997.js` 复核过 walk 的调用点：`walk(userLimitPx, mid, effSize, book, isBuy, maxSlippage, …)`
 * —— 传的是**钳过 reduce-only 的 effSize**，不是原始 sz）。
 *
 * 场景沿用 SIGLA-66 那组：ETH cross 20x、maxLeverage 25（mmr 0.02）、mark = mid = 1880、
 * 现有 short 0.1、可用抵押 9.52 → liveAccountValue = 9.52 + 3.76 = 13.28。
 */
import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import { AccountSummary } from "../../domain/entities/AccountSummary";
import { PerpMarket } from "../../domain/entities/PerpMarket";
import { Position } from "../../domain/entities/Position";
import { MarginService } from "./MarginService";

const ADDR = "0x1111111111111111111111111111111111111111" as unknown as Address;
const MARK = "1880";

/** 盘口 fixture：买侧 1881(0.1) / 1885(0.2) / 1900(5)，卖侧 1879(0.1) / 1875(0.2) / 1860(5)。 */
const BOOK = {
  asks: [
    { px: "1881", sz: "0.1" },
    { px: "1885", sz: "0.2" },
    { px: "1900", sz: "5" },
  ],
  bids: [
    { px: "1879", sz: "0.1" },
    { px: "1875", sz: "0.2" },
    { px: "1860", sz: "5" },
  ],
} as const;

function ethMarket(): PerpMarket {
  return new PerpMarket({
    coin: "ETH",
    assetIndex: 1,
    szDecimals: 4,
    maxLeverage: 25,
    onlyIsolated: false,
    isDelisted: false,
  });
}

function account(positions: ReadonlyArray<Position>): AccountSummary {
  return new AccountSummary({
    address: ADDR,
    accountValue: "13.28",
    totalMarginUsed: "9.4",
    withdrawable: "0",
    positions,
    crossAccountValue: "13.28",
    maintenanceMarginUsed: "3.76",
  });
}

function shortEth(size = "-0.1"): Position {
  return new Position({
    coin: "ETH",
    signedSize: size,
    entryPrice: MARK,
    leverage: 20,
    marginMode: "cross",
  });
}

function estimate(args: {
  readonly side: "long" | "short";
  readonly size: string;
  readonly position?: Position;
  readonly limitPrice?: string | null;
  readonly reduceOnly?: boolean;
  readonly maxSlippageBps?: number;
}) {
  const position = args.position;
  return MarginService.estimateForOrder({
    market: ethMarket(),
    side: args.side,
    size: args.size,
    price: args.limitPrice ?? MARK,
    markPrice: MARK,
    midPrice: MARK,
    book: BOOK,
    leverage: 20,
    marginMode: "cross",
    accountMode: "dexAbstraction",
    account: account(position ? [position] : []),
    ...(position ? { position } : {}),
    ...(args.limitPrice !== undefined ? { limitPrice: args.limitPrice } : {}),
    ...(args.reduceOnly !== undefined ? { reduceOnly: args.reduceOnly } : {}),
    ...(args.maxSlippageBps !== undefined ? { maxSlippageBps: args.maxSlippageBps } : {}),
  });
}

describe("estimateForOrder — totalNtlPos 取盘口 walk 的 clearing price（SIGLA-97）", () => {
  it("跨多档：clearing = 吃到的最后一档，不是 mid", () => {
    // sell 0.4 吃 bids：1879(0.1) → 1875(0.2) → 1860 吃满 ⇒ clearingPx 1860（我们此前用 mid 1880）。
    // 净仓 short 0.5 ⇒ totalNtlPos 930（旧口径 940）。
    const est = estimate({ side: "short", size: "0.4", position: shortEth() });
    expect(est.liquidationPrice?.toNumber()).toBeCloseTo(1934.7058823529412, 6);
  });

  it("吃单档：clearing = 首档价", () => {
    // buy 0.05 只吃 asks 首档 1881 ⇒ 净仓 short 0.05。
    const est = estimate({ side: "long", size: "0.05", position: shortEth() });
    expect(est.liquidationPrice?.toNumber()).toBeCloseTo(2103.5098039215686, 6);
  });

  it("吃不满盘口：剩余量按 bound 计价（市价 bound = 滑点价）", () => {
    // sell 10 吃穿可见档（合计 5.3）⇒ clearingPx = 滑点价 1880 × (1 − 8%) = 1729.6。
    const est = estimate({ side: "short", size: "10", position: shortEth() });
    expect(est.liquidationPrice?.toNumber()).toBeCloseTo(1930.8705882352942, 6);
  });

  it("吃不满盘口：bound 吃下单路径同源的 maxSlippage 设置（不是写死 8%）", () => {
    // 同上但滑点设 5% ⇒ bound = 1786。
    const est = estimate({ side: "short", size: "10", position: shortEth(), maxSlippageBps: 500 });
    expect(est.liquidationPrice?.toNumber()).toBeCloseTo(1932.5294117647059, 6);
  });

  it("sell 估算与提交共用 70% 有效滑点上限", () => {
    const atCap = estimate({
      side: "short",
      size: "10",
      position: shortEth(),
      maxSlippageBps: 7_000,
    });
    const aboveCap = estimate({
      side: "short",
      size: "10",
      position: shortEth(),
      maxSlippageBps: 10_000,
    });

    expect(aboveCap.liquidationPrice?.toString()).toBe(atCap.liquidationPrice?.toString());
  });

  it("越过限价边界即停：限价单 bound = 用户限价", () => {
    // limit buy 0.4 @1882：吃掉 1881(0.1) 后下一档 1885 > 1882 ⇒ 剩余按 bound 1882 ⇒ clearingPx 1882。
    const est = estimate({
      side: "long",
      size: "0.4",
      position: shortEth(),
      limitPrice: "1882",
    });
    expect(est.liquidationPrice?.toNumber()).toBeCloseTo(1822.3877551020407, 6);
  });

  it("walk 用的是 reduce-only 钳过的 effSize（不是原始 size）", () => {
    // reduce-only buy 0.4 但只有 short 0.1 ⇒ effSize 0.1、净仓 0 ⇒ liq = null（N/A）。
    const est = estimate({
      side: "long",
      size: "0.4",
      position: shortEth(),
      reduceOnly: true,
    });
    expect(est.liquidationPrice).toBeNull();
  });

  it("无持仓新开：clearing 吃到第三档 1900", () => {
    // buy 0.4 吃 asks：0.1 + 0.2 后 1900 吃满 ⇒ clearingPx 1900，净仓 long 0.4。
    const est = estimate({ side: "long", size: "0.4" });
    expect(est.liquidationPrice?.toNumber()).toBeCloseTo(1821.8367346938776, 6);
  });
});
