import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { SpotMarket } from "../../domain/entities/SpotMarket";
import { resolveSpotChaseDraft } from "./spotChaseDraft";
import type { SpotOrderDraft } from "./SpotOrderAssessment";

const market = new SpotMarket({
  name: "HYPE",
  tokenIdx: 1,
  assetIndex: 1,
  wsCoin: "@1",
  szDecimals: 2,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x01",
  isCanonical: false,
  isStrict: false,
});

function chaseDraft(overrides: Partial<SpotOrderDraft> = {}): SpotOrderDraft {
  return {
    side: "buy",
    orderType: "chase",
    orderBasis: "size",
    sizeInput: "1",
    valueInput: "",
    price: "",
    tif: "Alo",
    scaleTif: "Gtc",
    scaleStartPrice: "",
    scaleEndPrice: "",
    scaleTotalOrders: "",
    scaleSizeSkew: "1",
    twapRunningDays: "",
    twapRunningHours: "",
    twapRunningMinutes: "30",
    twapRandomize: false,
    twapAdvancedEnabled: false,
    twapTriggerPrice: "",
    twapMaxPrice: "",
    twapMinPrice: "",
    ...overrides,
  };
}

describe("resolveSpotChaseDraft", () => {
  it("统一计算 maker 首价、5% 边界与全局会话守卫", () => {
    const result = resolveSpotChaseDraft({
      draft: chaseDraft(),
      context: {
        market,
        availableBase: new BigNumber(10),
        availableQuote: new BigNumber(1000),
        maxSlippageBps: 50,
      },
      bbo: { bid: new BigNumber(10), ask: new BigNumber("10.01") },
      boundary: { enabled: true, unit: "percent", value: "5" },
      sessions: [],
      otherActiveCount: 0,
    });

    expect(result.price).toBe("10.001");
    expect(result.order.canSubmit).toBe(true);
    expect(result.order.vars).toMatchObject({ kind: "limit", tif: "Gtc" });
    expect(result.chase.vars).toMatchObject({ size: "1", boundaryPrice: "10.5" });
  });

  it("无 BBO 时不生成可提交 Chase", () => {
    const result = resolveSpotChaseDraft({
      draft: chaseDraft({
        side: "sell",
      }),
      context: {
        market,
        availableBase: new BigNumber(10),
        availableQuote: new BigNumber(1000),
        maxSlippageBps: 50,
      },
      bbo: undefined,
      boundary: { enabled: false, unit: "percent", value: "" },
      sessions: [],
      otherActiveCount: 0,
    });

    expect(result.order.canSubmit).toBe(false);
    expect(result.chase.vars).toBeNull();
  });

  it("写能力未就绪时距离超 5% 仍产出 chaseDistanceExceeded 且无提交变量", () => {
    const result = resolveSpotChaseDraft({
      draft: chaseDraft({
        sizeInput: "",
      }),
      context: {
        market,
        availableBase: new BigNumber(0),
        availableQuote: new BigNumber(0),
        maxSlippageBps: 50,
      },
      bbo: { bid: new BigNumber(10), ask: new BigNumber("10.01") },
      boundary: { enabled: true, unit: "percent", value: "6" },
      sessions: [],
      otherActiveCount: 0,
    });

    expect(result.chase.blockers).toContain("chaseDistanceExceeded");
    expect(result.chase.vars).toBeNull();
  });

  // SIGLA-1315：距离留空或非数字按官方口径视为无上限，不再产出 invalidChaseDistance
  // （`resolveChaseBoundary` 对 `!isFinite()` 的距离判 valid:true）。
  it.each(["", "not-a-number", "0"])("距离 %s 按无上限放行，不产出任何 chase blocker", (value) => {
    const result = resolveSpotChaseDraft({
      draft: chaseDraft(),
      context: {
        market,
        availableBase: new BigNumber(10),
        availableQuote: new BigNumber(1000),
        maxSlippageBps: 50,
      },
      bbo: { bid: new BigNumber(10), ask: new BigNumber("10.01") },
      boundary: { enabled: true, unit: "percent", value },
      sessions: [],
      otherActiveCount: 0,
    });

    expect(result.chase.blockers).toEqual([]);
  });

  it.each([
    { side: "buy" as const, sizeInput: "200", label: "Buy 超可用 USDC" },
    { side: "sell" as const, sizeInput: "20", label: "Sell 超可用 base" },
  ])("$label → insufficientBalance（SIGLA-1122，行为已存在，补回归）", ({ side, sizeInput }) => {
    const result = resolveSpotChaseDraft({
      draft: chaseDraft({ side, sizeInput }),
      context: {
        market,
        availableBase: new BigNumber(10),
        availableQuote: new BigNumber(1000),
        maxSlippageBps: 50,
      },
      bbo: { bid: new BigNumber(10), ask: new BigNumber("10.01") },
      boundary: { enabled: false, unit: "percent", value: "" },
      sessions: [],
      otherActiveCount: 0,
    });

    expect(result.order.blockers).toContain("insufficientBalance");
    expect(result.order.canSubmit).toBe(false);
    expect(result.chase.vars).toBeNull();
  });

  it("全局五个活跃会话及同市场同方向均阻止启动", () => {
    const active = {
      status: "active" as const,
      side: "buy" as const,
      market,
    };
    const result = resolveSpotChaseDraft({
      draft: chaseDraft(),
      context: {
        market,
        availableBase: new BigNumber(10),
        availableQuote: new BigNumber(1000),
        maxSlippageBps: 50,
      },
      bbo: { bid: new BigNumber(10), ask: new BigNumber("10.01") },
      boundary: { enabled: false, unit: "percent", value: "" },
      sessions: Array.from({ length: 5 }, () => active),
      otherActiveCount: 0,
    });

    expect(result.chase.blockers).toEqual(["chaseActiveLimit", "chaseDuplicateSide"]);
    expect(result.chase.vars).toBeNull();
  });

  it.each([1, 3, 5])(
    "永续已有 %i 条活跃 Chase：现货第 (5−N+1) 条被 chaseActiveLimit 拦下（SIGLA-967）",
    (otherActiveCount) => {
      const own = (count: number) =>
        Array.from({ length: count }, () => ({
          status: "active" as const,
          side: "sell" as const,
          market,
        }));
      const resolve = (ownCount: number) =>
        resolveSpotChaseDraft({
          draft: chaseDraft(),
          context: {
            market,
            availableBase: new BigNumber(10),
            availableQuote: new BigNumber(1000),
            maxSlippageBps: 50,
          },
          bbo: { bid: new BigNumber(10), ask: new BigNumber("10.01") },
          boundary: { enabled: false, unit: "percent", value: "" },
          sessions: own(ownCount),
          otherActiveCount,
        });

      expect(resolve(5 - otherActiveCount).chase.blockers).toContain("chaseActiveLimit");
      if (otherActiveCount < 5) {
        expect(resolve(4 - otherActiveCount).chase.blockers).not.toContain("chaseActiveLimit");
      }
    },
  );

  // SIGLA-1152：展示 Order Value 锚 mid（买卖同价），校验仍锚 chase 价。
  describe("Order Value 锚 mid", () => {
    const resolve = (over: {
      side: "buy" | "sell";
      sizeInput?: string;
      bid?: string;
      ask?: string;
      mid?: string;
    }) =>
      resolveSpotChaseDraft({
        draft: chaseDraft({ side: over.side, sizeInput: over.sizeInput ?? "5" }),
        context: {
          market,
          availableBase: new BigNumber(100),
          availableQuote: new BigNumber(1000),
          ...(over.mid === undefined ? {} : { mid: over.mid }),
          maxSlippageBps: 50,
        },
        bbo: { bid: new BigNumber(over.bid ?? "10"), ask: new BigNumber(over.ask ?? "12") },
        boundary: { enabled: false, unit: "percent", value: "" },
        sessions: [],
        otherActiveCount: 0,
      });

    it.each(["buy", "sell"] as const)("%s：orderValue = size × mid，不跟 chase 价", (side) => {
      const result = resolve({ side, mid: "11" });
      expect(result.price).not.toBe("11");
      expect(result.order.orderValue?.toFixed()).toBe("55");
      expect(result.order.vars).toMatchObject({ kind: "limit", tif: "Gtc", price: result.price });
    });

    it("mid 缺席 ⇒ orderValue 为 null，不回落 chase 价", () => {
      expect(resolve({ side: "buy" }).order.orderValue).toBeNull();
    });

    it("BBO 缺席（折不出追价）⇒ orderValue 仍为 null，不凭 mid 估值", () => {
      const result = resolveSpotChaseDraft({
        draft: chaseDraft({ sizeInput: "5" }),
        context: {
          market,
          availableBase: new BigNumber(100),
          availableQuote: new BigNumber(1000),
          mid: "11",
          maxSlippageBps: 50,
        },
        bbo: undefined,
        boundary: { enabled: false, unit: "percent", value: "" },
        sessions: [],
        otherActiveCount: 0,
      });
      expect(result.order.orderValue).toBeNull();
    });

    it.each(["0", "abc"])("mid=%s ⇒ orderValue 为 null", (mid) => {
      expect(resolve({ side: "buy", mid }).order.orderValue).toBeNull();
    });

    it("mid × size ≥ 10 但 chase 价 × size < 10 仍 belowMinNotional", () => {
      const result = resolve({ side: "buy", sizeInput: "1", bid: "9", ask: "13", mid: "11" });
      expect(result.order.orderValue?.toFixed()).toBe("11");
      expect(result.order.blockers).toContain("belowMinNotional");
      expect(result.order.vars).toBeNull();
    });
  });
});
