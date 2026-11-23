/**
 * 账户摘要的**复杂度计数护栏**（ADR-0131 决策 1）。
 *
 * 断言的不是耗时、是**次数**——次数与机器、与 build 模式无关，故能进 CI 且不 flaky。
 * 判据一律是「两组入参对比」而不是魔法常数：常数会随业务字段增减而假红，
 * 阶只在复杂度**真的退化**时才红（比如有人又把估值改回按市场整份重扫）。
 */
import { describe, expect, it, vi } from "vitest";

import type { PerpsDexAccountRisk } from "@sigla/perps";
import type { SpotUsdcMarketTopology } from "@sigla/spot";
import { SpotUsdcMarketIndex } from "@sigla/spot/testing";

import { buildAccountModeSummary, type TradePortfolioBalanceInput } from "./AccountModeSummary";

/** `new BigNumber(...)` 的显式构造计数器；bignumber.js 内部运算走的是内部构造器，不入账。 */
const counter = vi.hoisted(() => ({ constructions: 0 }));

vi.mock("bignumber.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("bignumber.js")>();
  class CountedBigNumber extends actual.default {
    constructor(...args: ConstructorParameters<typeof actual.default>) {
      counter.constructions += 1;
      super(...args);
    }
  }
  return { ...actual, default: CountedBigNumber, BigNumber: CountedBigNumber };
});

const BigNumber = (await import("bignumber.js")).default;

/**
 * collateral token 5 与 7 各有一条 USDC 直报价市场，其余全是与估值无关的噪音市场。
 * 🔴 噪音市场**也有价**（见 {@link valuationOver}）——否则「整份重扫」的退化实现会因为
 * 噪音无价而不构造 BigNumber，计数护栏就咬不动它了。
 */
function topologyWith(marketCount: number): ReadonlyArray<SpotUsdcMarketTopology> {
  const noise = Array.from({ length: marketCount }, (_, i) => ({
    name: `NOISE${i}`,
    tokenIdx: i + 100,
    quoteTokenIdx: 0,
    wsCoin: `@${i + 100}`,
  }));
  return [
    { name: "USDH", tokenIdx: 5, quoteTokenIdx: 0, wsCoin: "@5" },
    { name: "USDE", tokenIdx: 7, quoteTokenIdx: 0, wsCoin: "@7" },
    ...noise,
  ];
}

const MARK_BY_WS_COIN: Record<string, string> = { "@5": "0.999", "@7": "1.001" };

function valuationOver(marketCount: number, onRead?: (wsCoin: string) => void) {
  return new SpotUsdcMarketIndex(topologyWith(marketCount)).valuationWith((wsCoin) => {
    onRead?.(wsCoin);
    return new BigNumber(MARK_BY_WS_COIN[wsCoin] ?? "1.5");
  });
}

function dexOn(collateralToken: number, index: number): PerpsDexAccountRisk {
  return {
    dex: `dex${index}`,
    collateralToken,
    marginSummary: {
      accountValue: new BigNumber("100"),
      totalNotionalPosition: new BigNumber("80"),
    },
    crossMarginSummary: {
      accountValue: new BigNumber("90"),
      totalNotionalPosition: new BigNumber("70"),
    },
    crossMaintenanceMargin: new BigNumber("4.5"),
    withdrawable: new BigNumber("200"),
    isolatedMargin: new BigNumber("1"),
    positions: [
      {
        coin: "BTC",
        marginMode: "cross",
        marginUsed: new BigNumber("8"),
        unrealizedPnl: new BigNumber("1.25"),
      },
    ],
  };
}

/** 余额固定覆盖全部 collateral token，另加 `extra` 个与估值无关的普通 token 余额。 */
function balancesOf(
  collateralTokens: ReadonlyArray<number>,
  extra: number,
): ReadonlyArray<TradePortfolioBalanceInput> {
  return [
    ...collateralTokens.map((token) => ({ token, total: new BigNumber("50") })),
    ...Array.from({ length: extra }, (_, i) => ({
      token: i + 200,
      total: new BigNumber("10"),
    })),
  ];
}

/** 只量被测那一段：夹具的构造在计数清零之前完成。 */
function countConstructions(run: () => void): number {
  counter.constructions = 0;
  run();
  return counter.constructions;
}

function summarize(input: {
  readonly marketCount: number;
  readonly dexCount: number;
  readonly extraBalances: number;
  /** dex 轮流落在这些 collateral token 上；查表次数只该随它的**基数**走。 */
  readonly collateralTokens?: ReadonlyArray<number>;
  readonly onRead?: (wsCoin: string) => void;
}): () => void {
  const collateralTokens = input.collateralTokens ?? [5];
  const valuation = valuationOver(input.marketCount, input.onRead);
  const dexes = Array.from({ length: input.dexCount }, (_, i) =>
    dexOn(collateralTokens[i % collateralTokens.length]!, i),
  );
  const collateralBalances = balancesOf(collateralTokens, input.extraBalances);
  const portfolioValue = new BigNumber("1000");
  return () => {
    buildAccountModeSummary("unifiedAccount", portfolioValue, {
      dexes,
      valuation,
      collateralBalances,
    });
  };
}

describe("buildAccountModeSummary 的复杂度阶", () => {
  it("BigNumber 构造次数与市场数无关（1 个市场 vs 500 个市场）", () => {
    const few = countConstructions(summarize({ marketCount: 1, dexCount: 4, extraBalances: 6 }));
    const many = countConstructions(summarize({ marketCount: 500, dexCount: 4, extraBalances: 6 }));

    expect(many).toBe(few);
  });

  it("BigNumber 构造次数按 dex 数线性增长（每多一个 dex 的增量恒定）", () => {
    const at = (dexCount: number) =>
      countConstructions(summarize({ marketCount: 500, dexCount, extraBalances: 4 }));

    expect(at(4) - at(3)).toBe(at(2) - at(1));
  });

  it("BigNumber 构造次数按 balance 数线性增长（每多一个 balance 的增量恒定）", () => {
    const at = (extraBalances: number) =>
      countConstructions(summarize({ marketCount: 500, dexCount: 2, extraBalances }));

    expect(at(8) - at(6)).toBe(at(4) - at(2));
  });

  it("aggregatePerpsAccountRisk 单趟遍历 dexes", () => {
    // Manual 变体只有 aggregate 会碰 dexes（ratio / leverage 是 unified / PM 专属），
    // 故这里数到的遍历次数就是 aggregate 自己的趟数。
    const valuation = valuationOver(1);
    const dexes = [dexOn(5, 0), dexOn(7, 1)];
    let passes = 0;
    const counted = new Proxy(dexes, {
      get(target, property, receiver): unknown {
        if (property === Symbol.iterator) passes += 1;
        return Reflect.get(target, property, receiver);
      },
    });

    buildAccountModeSummary("disabled", undefined, { dexes: counted, valuation });

    expect(passes).toBe(1);
  });

  it("估值查表次数 = distinct collateral token 数，不随市场数增长", () => {
    const readsWith = (marketCount: number) => {
      const reads: string[] = [];
      summarize({
        marketCount,
        dexCount: 6,
        extraBalances: 6,
        collateralTokens: [5, 7],
        onRead: (wsCoin) => reads.push(wsCoin),
      })();
      return reads;
    };

    // 6 个 dex 轮流落在 token 5 / 7 上 ⇒ 无论几百个市场，都只查这两个 token 各一次。
    expect(readsWith(1)).toEqual(["@5", "@7"]);
    expect(readsWith(500)).toEqual(["@5", "@7"]);
  });
});
