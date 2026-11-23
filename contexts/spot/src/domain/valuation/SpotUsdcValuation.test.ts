import BigNumber from "bignumber.js";
import { describe, expect, it, vi } from "vitest";

import {
  SpotUsdcMarketIndex,
  spotUsdcMarketIndexFor,
  type SpotUsdcMarketTopology,
} from "./SpotUsdcValuation";

/** 拓扑夹具：`name` 是 coin 名（可重名），`tokenIdx` 才是身份。 */
function topology(
  name: string,
  tokenIdx: number,
  quoteTokenIdx: number,
  wsCoin: string,
): SpotUsdcMarketTopology {
  return { name, tokenIdx, quoteTokenIdx, wsCoin };
}

/** 价格帧读口夹具：按 wsCoin 交出 mark；未列出的市场视为缺帧。 */
function frame(marks: Record<string, string>) {
  return vi.fn((wsCoin: string) => {
    const px = marks[wsCoin];
    return px === undefined ? undefined : new BigNumber(px);
  });
}

const HYPE_USDC = topology("HYPE", 150, 0, "@107");
const USDH_USDC = topology("USDH", 5, 0, "@200");
const BTC_USDH = topology("BTC", 20, 5, "@300");
const BTC_USDC = topology("BTC", 20, 0, "@301");

describe("SpotUsdcValuation.markFor", () => {
  it("USDC 自身估值为 1，且不读价格帧", () => {
    const reads = frame({});
    const valuation = new SpotUsdcMarketIndex([HYPE_USDC]).valuationWith(reads);

    expect(valuation.markFor(0)?.toFixed()).toBe("1");
    expect(reads).not.toHaveBeenCalled();
  });

  it("直报价 token 走官方 USDC mark", () => {
    const valuation = new SpotUsdcMarketIndex([HYPE_USDC]).valuationWith(frame({ "@107": "2311" }));

    expect(valuation.markFor(150)?.toFixed()).toBe("2311");
  });

  it("非 USDC 报价 token 经 quote token 的直报价折算一跳", () => {
    const valuation = new SpotUsdcMarketIndex([BTC_USDH, USDH_USDC]).valuationWith(
      frame({ "@300": "100000", "@200": "0.999" }),
    );

    expect(valuation.markFor(20)?.toFixed()).toBe("99900");
  });

  it("同一 token 兼有直报价与 quote 路径时优先直报价", () => {
    const valuation = new SpotUsdcMarketIndex([BTC_USDH, USDH_USDC, BTC_USDC]).valuationWith(
      frame({ "@300": "100000", "@200": "0.999", "@301": "100100" }),
    );

    expect(valuation.markFor(20)?.toFixed()).toBe("100100");
  });

  it("同一 token 有多条 USDC 直报价时取拓扑里的第一条", () => {
    const valuation = new SpotUsdcMarketIndex([
      BTC_USDC,
      topology("BTC", 20, 0, "@302"),
    ]).valuationWith(frame({ "@301": "100100", "@302": "99000" }));

    expect(valuation.markFor(20)?.toFixed()).toBe("100100");
  });

  it("价格缺帧不伪造价格", () => {
    const valuation = new SpotUsdcMarketIndex([HYPE_USDC]).valuationWith(frame({}));

    expect(valuation.markFor(150)).toBeUndefined();
  });

  it("无任何市场路径的 token 交出 undefined", () => {
    const valuation = new SpotUsdcMarketIndex([HYPE_USDC]).valuationWith(frame({ "@107": "2311" }));

    expect(valuation.markFor(99)).toBeUndefined();
  });

  it("换算只走一跳：quote token 自身也要中转时不做图搜索", () => {
    const eurUsdh = topology("EUR", 30, 5, "@400");
    const valuation = new SpotUsdcMarketIndex([eurUsdh, BTC_USDH]).valuationWith(
      frame({ "@400": "1.1", "@300": "100000" }),
    );

    // USDH(5) 自身没有 USDC 直报价 ⇒ EUR 不可估值（而不是经 BTC 绕第二跳）。
    expect(valuation.markFor(30)).toBeUndefined();
  });
});

describe("SpotUsdcMarketIndex.usdcQuotedToken", () => {
  it("USDC 恒定映射到结算 token", () => {
    expect(new SpotUsdcMarketIndex([]).usdcQuotedToken("USDC")).toBe(0);
  });

  it("按 coin 名交出唯一的 USDC 直报价 token", () => {
    expect(new SpotUsdcMarketIndex([HYPE_USDC, BTC_USDH]).usdcQuotedToken("HYPE")).toBe(150);
  });

  it("非 USDC 报价的市场不参与 coin 名解析", () => {
    expect(new SpotUsdcMarketIndex([BTC_USDH]).usdcQuotedToken("BTC")).toBeUndefined();
  });

  it("同名不同 token 有歧义时不猜", () => {
    const index = new SpotUsdcMarketIndex([BTC_USDC, topology("BTC", 197, 0, "@302")]);

    expect(index.usdcQuotedToken("BTC")).toBeUndefined();
  });
});

describe("复杂度护栏（ADR-0131 决策 1）", () => {
  it("同一拓扑快照只建一次索引", () => {
    const markets = [HYPE_USDC, USDH_USDC, BTC_USDH];
    let iterations = 0;
    const counted = new Proxy(markets, {
      get(target, property, receiver): unknown {
        if (property === Symbol.iterator) iterations += 1;
        return Reflect.get(target, property, receiver);
      },
    });

    const first = spotUsdcMarketIndexFor(counted);
    const second = spotUsdcMarketIndexFor(counted);

    expect(second).toBe(first);
    expect(iterations).toBe(1);
  });

  it("拓扑快照换身份才重建索引", () => {
    const markets = [HYPE_USDC];

    expect(spotUsdcMarketIndexFor([...markets])).not.toBe(spotUsdcMarketIndexFor([...markets]));
  });

  it("构造估值器是 O(1)：不遍历市场、不读价格帧", () => {
    const many = Array.from({ length: 500 }, (_, i) => topology(`T${i}`, i + 1, 0, `@${i}`));
    const index = spotUsdcMarketIndexFor(many);
    const reads = frame({});

    index.valuationWith(reads);

    expect(reads).not.toHaveBeenCalled();
  });

  it("markFor 的查表次数只随 distinct token 增长，不随市场数增长", () => {
    const noise = Array.from({ length: 500 }, (_, i) => topology(`T${i}`, i + 10, 0, `@${i + 10}`));
    const index = spotUsdcMarketIndexFor([HYPE_USDC, USDH_USDC, ...noise]);
    const reads = frame({ "@107": "2311", "@200": "0.999" });
    const valuation = index.valuationWith(reads);

    valuation.markFor(150);
    valuation.markFor(5);
    valuation.markFor(150);
    valuation.markFor(5);

    expect(reads).toHaveBeenCalledTimes(2);
  });
});
