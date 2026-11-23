// Stablecoin Swap 内核（SIGLA-1013）——经 `@sigla/spot` 包根测输入 → 输出。
// 公式与夹具数值取自 SIGLA-1010 spike FINDINGS §2–§6 的 testnet 实测 / 官方 UI 对拍。
import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { BUILDER_FEE_RATE } from "@sigla/shared-kernel";

import { SpotMarket } from "../entities/SpotMarket";
// 成交分类已不出包根（壳只消费回执），domain 纯函数在此直测。
import {
  classifyStablecoinSwapResult,
  quoteStablecoinSwap,
  stablecoinSwapMaxAmount,
  StablecoinSwapRoutes,
  stablecoinSwapRoutesFor,
} from "./stablecoinSwap";

function market(fields: {
  readonly name: string;
  readonly tokenIdx: number;
  readonly quoteTokenIdx: number;
  readonly assetIndex: number;
  readonly szDecimals?: number;
  readonly quote?: string;
}): SpotMarket {
  return new SpotMarket({
    name: fields.name,
    tokenIdx: fields.tokenIdx,
    quoteTokenIdx: fields.quoteTokenIdx,
    assetIndex: fields.assetIndex,
    wsCoin: `@${fields.assetIndex}`,
    szDecimals: fields.szDecimals ?? 2,
    quote: fields.quote ?? "USDC",
    tokenId: "0x00",
    isCanonical: false,
    isStrict: false,
  });
}

// testnet spotMeta 形状（2026-10-05 实测）：只有 TZERO/USDC、USDZZ/USDC 两个直接 stable 盘；
// USDT↔USDZZ 无直接盘；TZERO / USDZZ 都另作 HYPE 盘的 quote（⇒ quote asset）。
const TESTNET = {
  tzeroUsdc: market({ name: "TZERO", tokenIdx: 1204, quoteTokenIdx: 0, assetIndex: 1115 }),
  usdzzUsdc: market({ name: "USDZZ", tokenIdx: 1328, quoteTokenIdx: 0, assetIndex: 1200 }),
  hypeUsdc: market({ name: "HYPE", tokenIdx: 1105, quoteTokenIdx: 0, assetIndex: 1035 }),
  hypeTzero: market({
    name: "HYPE",
    tokenIdx: 1105,
    quoteTokenIdx: 1204,
    assetIndex: 1116,
    quote: "TZERO",
  }),
  hypeUsdzz: market({
    name: "HYPE",
    tokenIdx: 1105,
    quoteTokenIdx: 1328,
    assetIndex: 1201,
    quote: "USDZZ",
  }),
  // 非 quote asset 作 base 的稳定币对照：USDGOY 不作任何盘的 quote ⇒ 无 80% 折扣。
  usdgoyUsdc: market({ name: "USDGOY", tokenIdx: 1400, quoteTokenIdx: 0, assetIndex: 3038 }),
};
const TESTNET_MARKETS = Object.values(TESTNET);
// 白名单只给 token index；显示名由 spotMeta L1 名经 Spot Token Display Name 映射（TZERO → USDT）。
const TESTNET_TOKENS = [0, 1204, 1328];

const MAINNET_MARKETS = [
  market({ name: "USDT0", tokenIdx: 268, quoteTokenIdx: 0, assetIndex: 166 }),
  market({ name: "USDH", tokenIdx: 360, quoteTokenIdx: 0, assetIndex: 230 }),
  market({ name: "USDE", tokenIdx: 235, quoteTokenIdx: 0, assetIndex: 150 }),
  market({ name: "HYPE", tokenIdx: 150, quoteTokenIdx: 268, assetIndex: 207, quote: "USDT0" }),
  market({ name: "HYPE", tokenIdx: 150, quoteTokenIdx: 360, assetIndex: 232, quote: "USDH" }),
  market({ name: "HYPE", tokenIdx: 150, quoteTokenIdx: 235, assetIndex: 151, quote: "USDE" }),
];
const MAINNET_TOKENS = [0, 268, 360];

const labels = (tokens: ReadonlyArray<{ readonly label: string }>) => tokens.map((t) => t.label);

describe("StablecoinSwapRoutes —— 白名单 + spotMeta 推导配对", () => {
  it("testnet：Sell=USDC → Buy{USDT, USDZZ}；Sell=USDT → {USDC}；Sell=USDZZ → {USDC}（官方下拉实测）", () => {
    const routes = new StablecoinSwapRoutes("testnet", TESTNET_TOKENS, TESTNET_MARKETS);
    expect(labels(routes.sellOptions)).toEqual(["USDC", "USDT", "USDZZ"]);
    expect(labels(routes.buyOptionsFor(0))).toEqual(["USDT", "USDZZ"]);
    expect(labels(routes.buyOptionsFor(1204))).toEqual(["USDC"]);
    expect(labels(routes.buyOptionsFor(1328))).toEqual(["USDC"]);
  });

  it("显示名 = spotMeta L1 名经 Spot Token Display Name 映射（TZERO / USDT0 → USDT，其余原名）", () => {
    const testnet = new StablecoinSwapRoutes("testnet", TESTNET_TOKENS, TESTNET_MARKETS);
    expect(testnet.labelFor(1204)).toBe("USDT");
    expect(testnet.labelFor(0)).toBe("USDC");
    expect(testnet.labelFor(1328)).toBe("USDZZ");
    const mainnet = new StablecoinSwapRoutes("mainnet", MAINNET_TOKENS, MAINNET_MARKETS);
    expect(mainnet.labelFor(268)).toBe("USDT");
    // 映射表按网络隔离：mainnet 白名单 index 套 testnet 表不改名
    expect(new StablecoinSwapRoutes("testnet", MAINNET_TOKENS, MAINNET_MARKETS).labelFor(268)).toBe(
      "USDT0",
    );
  });

  it("同一 (白名单, markets) 快照只建一次索引", () => {
    expect(stablecoinSwapRoutesFor("testnet", TESTNET_TOKENS, TESTNET_MARKETS)).toBe(
      stablecoinSwapRoutesFor("testnet", TESTNET_TOKENS, TESTNET_MARKETS),
    );
    expect(stablecoinSwapRoutesFor("testnet", TESTNET_TOKENS, [...TESTNET_MARKETS])).not.toBe(
      stablecoinSwapRoutesFor("testnet", TESTNET_TOKENS, TESTNET_MARKETS),
    );
  });

  it("Buy 列表永不含 Sell 本身", () => {
    const routes = new StablecoinSwapRoutes("testnet", TESTNET_TOKENS, TESTNET_MARKETS);
    for (const sell of routes.sellOptions) {
      expect(routes.buyOptionsFor(sell.tokenIndex).map((t) => t.tokenIndex)).not.toContain(
        sell.tokenIndex,
      );
    }
  });

  it("mainnet：USDC↔USDT(USDT0)、USDC↔USDH；白名单外的 USDE 不出现", () => {
    const routes = new StablecoinSwapRoutes("mainnet", MAINNET_TOKENS, MAINNET_MARKETS);
    expect(labels(routes.sellOptions)).toEqual(["USDC", "USDT", "USDH"]);
    expect(labels(routes.buyOptionsFor(0))).toEqual(["USDT", "USDH"]);
    expect(labels(routes.buyOptionsFor(268))).toEqual(["USDC"]);
  });

  it("(sell, buy) → (pair, side)：sell 是 base 即卖，sell 是 quote 即买", () => {
    const routes = new StablecoinSwapRoutes("testnet", TESTNET_TOKENS, TESTNET_MARKETS);
    expect(routes.routeFor(0, 1328)).toMatchObject({ market: TESTNET.usdzzUsdc, side: "buy" });
    expect(routes.routeFor(1328, 0)).toMatchObject({ market: TESTNET.usdzzUsdc, side: "sell" });
    expect(routes.routeFor(1204, 1328)).toBeUndefined();
    expect(routes.routeFor(0, 0)).toBeUndefined();
  });

  it("白名单币在 spotMeta 缺直接盘即自动消失（不写死可达性）", () => {
    const routes = new StablecoinSwapRoutes("testnet", TESTNET_TOKENS, [TESTNET.usdzzUsdc]);
    expect(labels(routes.sellOptions)).toEqual(["USDC", "USDZZ"]);
    expect(labels(routes.buyOptionsFor(0))).toEqual(["USDZZ"]);
  });

  it("Buy 回落：原 Buy 仍可达则保留，否则取首个候选（Sell=USDC ⇒ USDT，否则 USDC）", () => {
    const routes = new StablecoinSwapRoutes("testnet", TESTNET_TOKENS, TESTNET_MARKETS);
    expect(routes.resolveBuy(0, 1328)).toBe(1328);
    expect(routes.resolveBuy(0, 0)).toBe(1204);
    expect(routes.resolveBuy(1328, 1204)).toBe(0);
  });

  it("stable pair 谓词：base 也是 quote asset（作某盘 quote）才享 80% 折扣", () => {
    const routes = new StablecoinSwapRoutes("testnet", [...TESTNET_TOKENS, 1400], TESTNET_MARKETS);
    expect(routes.routeFor(0, 1328)?.isStablePair).toBe(true);
    expect(routes.routeFor(0, 1400)?.isStablePair).toBe(false);
  });
});

describe("quoteStablecoinSwap —— 下单参数 / 到手 / 手续费（FINDINGS §6）", () => {
  const routes = new StablecoinSwapRoutes("testnet", TESTNET_TOKENS, TESTNET_MARKETS);
  const buyUsdzz = routes.routeFor(0, 1328);
  const sellUsdzz = routes.routeFor(1328, 0);
  const TAKER = "0.0007";

  it("买 base（12 USDC → USDZZ @mid 0.985）= run-B：限价 0.99485、sz 12.18、到手 12.18、费 0.0017052", () => {
    const quote = quoteStablecoinSwap({
      route: buyUsdzz,
      amountInput: "12",
      available: new BigNumber("100"),
      referencePx: "0.985",
      takerFeeRate: TAKER,
    });
    expect(quote.blocker).toBeUndefined();
    expect(quote.order).toMatchObject({
      market: TESTNET.usdzzUsdc,
      side: "buy",
      price: "0.99485",
      size: "12.18",
    });
    expect(quote.receive?.toFixed()).toBe("12.18");
    // 12.18 × 0.07% × 0.2（stable）；买侧不收 builder。
    expect(quote.estimatedFee?.toFixed()).toBe("0.0017052");
  });

  it("官方 UI 对拍：输入 9 ⇒ You receive approx. 9.13（floor(9 / 0.985, 2)）", () => {
    const quote = quoteStablecoinSwap({
      route: buyUsdzz,
      amountInput: "9",
      available: new BigNumber("100"),
      referencePx: "0.985",
      takerFeeRate: TAKER,
    });
    expect(quote.receive?.toFixed()).toBe("9.13");
    // quoteValue 9 < 10 ⇒ 挡回。
    expect(quote.blocker).toBe("belowMinimum");
    expect(quote.order).toBeUndefined();
  });

  it("卖 base（12.17 USDZZ → USDC @mid 0.985）：限价 ceil 到 tick 0.97515、sz=amount、费含卖侧 builder 不打折", () => {
    const quote = quoteStablecoinSwap({
      route: sellUsdzz,
      amountInput: "12.17",
      available: new BigNumber("12.17"),
      referencePx: "0.985",
      takerFeeRate: TAKER,
    });
    expect(quote.order).toMatchObject({ side: "sell", price: "0.97515", size: "12.17" });
    // floor(12.17 × 0.985, 2) = 11.98
    expect(quote.receive?.toFixed()).toBe("11.98");
    const expected = new BigNumber("11.98").times(
      new BigNumber(TAKER).times("0.2").plus(BUILDER_FEE_RATE),
    );
    expect(quote.estimatedFee?.toFixed()).toBe(expected.toFixed());
  });

  it("5 sig figs 规整：mid 0.7625 买 ⇒ 0.770125 floor 到 0.77012", () => {
    const quote = quoteStablecoinSwap({
      route: routes.routeFor(0, 1204),
      amountInput: "12",
      available: new BigNumber("100"),
      referencePx: "0.7625",
      takerFeeRate: TAKER,
    });
    expect(quote.order?.price).toBe("0.77012");
  });

  it("买侧余额守卫（D5）：MAX 附近 size = min(floor(amount/mid), floor(available/limitPx))", () => {
    const quote = quoteStablecoinSwap({
      route: buyUsdzz,
      amountInput: "20",
      available: new BigNumber("20"),
      referencePx: "0.985",
      takerFeeRate: TAKER,
    });
    // floor(20 / 0.985) = 20.30；floor(20 / 0.99485) = 20.10 ⇒ 守卫生效
    expect(quote.order?.size).toBe("20.1");
    expect(quote.receive?.toFixed()).toBe("20.1");
  });

  it("非 stable pair 不打折（USDGOY 不是 quote asset）", () => {
    const withGoy = new StablecoinSwapRoutes("testnet", [...TESTNET_TOKENS, 1400], TESTNET_MARKETS);
    const quote = quoteStablecoinSwap({
      route: withGoy.routeFor(0, 1400),
      amountInput: "20",
      available: new BigNumber("100"),
      referencePx: "0.992",
      takerFeeRate: TAKER,
    });
    expect(quote.estimatedFee?.toFixed()).toBe((quote.receive as BigNumber).times(TAKER).toFixed());
  });

  it("费率未到 ⇒ estimatedFee 缺席（不补 0），不挡提交", () => {
    const quote = quoteStablecoinSwap({
      route: buyUsdzz,
      amountInput: "12",
      available: new BigNumber("100"),
      referencePx: "0.985",
      takerFeeRate: undefined,
    });
    expect(quote.estimatedFee).toBeUndefined();
    expect(quote.blocker).toBeUndefined();
  });

  it("超过 2 位小数的输入按 lot floor（官方输入框 nDecimals = 2）", () => {
    const quote = quoteStablecoinSwap({
      route: sellUsdzz,
      amountInput: "12.179",
      available: new BigNumber("100"),
      referencePx: "0.985",
      takerFeeRate: TAKER,
    });
    expect(quote.order?.size).toBe("12.17");
  });

  describe("非法输入挡回", () => {
    const base = {
      route: buyUsdzz,
      available: new BigNumber("100"),
      referencePx: "0.985",
      takerFeeRate: TAKER,
    } as const;

    it.each([
      ["", "amountRequired"],
      ["   ", "amountRequired"],
      ["0", "amountInvalid"],
      ["0.001", "amountInvalid"],
      ["-5", "amountInvalid"],
      ["abc", "amountInvalid"],
      ["1..2", "amountInvalid"],
      ["Infinity", "amountInvalid"],
    ])("%j ⇒ %s，不出订单", (amountInput, blocker) => {
      const quote = quoteStablecoinSwap({ ...base, amountInput });
      expect(quote.blocker).toBe(blocker);
      expect(quote.order).toBeUndefined();
    });

    it("超余额 ⇒ insufficientBalance，仍给到手 / 手续费估算", () => {
      const quote = quoteStablecoinSwap({ ...base, amountInput: "100.01" });
      expect(quote.blocker).toBe("insufficientBalance");
      expect(quote.order).toBeUndefined();
      expect(quote.receive?.toFixed()).toBe("101.53");
    });

    it("无参考价 ⇒ priceUnavailable", () => {
      const quote = quoteStablecoinSwap({ ...base, amountInput: "12", referencePx: null });
      expect(quote.blocker).toBe("priceUnavailable");
      expect(quote.receive).toBeUndefined();
    });

    it("无直接盘 ⇒ routeUnavailable", () => {
      const quote = quoteStablecoinSwap({ ...base, route: undefined, amountInput: "12" });
      expect(quote.blocker).toBe("routeUnavailable");
    });

    it("卖侧 quote 计值 < 10 ⇒ belowMinimum（quoteValue = 到手 USDC）", () => {
      const quote = quoteStablecoinSwap({
        ...base,
        route: sellUsdzz,
        amountInput: "10.1",
        referencePx: "0.985",
      });
      // floor(10.1 × 0.985, 2) = 9.94 < 10
      expect(quote.blocker).toBe("belowMinimum");
    });
  });
});

describe("stablecoinSwapMaxAmount", () => {
  const routes = new StablecoinSwapRoutes("testnet", TESTNET_TOKENS, TESTNET_MARKETS);

  it("MAX = floor(spot 可用, base szDecimals)", () => {
    expect(
      stablecoinSwapMaxAmount(routes.routeFor(0, 1328), new BigNumber("12.34567891"))?.toFixed(),
    ).toBe("12.34");
  });

  it("无盘 ⇒ undefined；负余额夹到 0", () => {
    expect(stablecoinSwapMaxAmount(undefined, new BigNumber("5"))).toBeUndefined();
    expect(stablecoinSwapMaxAmount(routes.routeFor(0, 1328), new BigNumber("-1"))?.toFixed()).toBe(
      "0",
    );
  });
});

describe("classifyStablecoinSwapResult —— 全成 / 部分 / 滑点零成交 / 拒单（FINDINGS §1）", () => {
  const routes = new StablecoinSwapRoutes("testnet", TESTNET_TOKENS, TESTNET_MARKETS);
  const order = {
    market: TESTNET.usdzzUsdc,
    side: "buy" as const,
    price: "0.99485",
    size: "12.18",
  };

  it("filled 且 totalSz == sz ⇒ filled；买侧 sold = totalSz × avgPx（USDC）、bought = totalSz", () => {
    const outcome = classifyStablecoinSwapResult(order, {
      status: "filled",
      totalSz: "12.18",
      avgPx: "0.99",
    });
    expect(outcome.status).toBe("filled");
    if (outcome.status !== "filled") return;
    expect(outcome.sold.toFixed()).toBe("12.0582");
    expect(outcome.bought.toFixed()).toBe("12.18");
  });

  it("filled 但 totalSz < sz ⇒ partial（回执不标「部分」，run-E 17.63/20）", () => {
    const outcome = classifyStablecoinSwapResult(
      { ...order, size: "20" },
      { status: "filled", totalSz: "17.63", avgPx: "1.002" },
    );
    expect(outcome).toMatchObject({ status: "partial" });
    if (outcome.status !== "partial") return;
    expect(outcome.filledSize.toFixed()).toBe("17.63");
    expect(outcome.requestedSize.toFixed()).toBe("20");
  });

  it("卖侧：sold = totalSz（base）、bought = totalSz × avgPx", () => {
    const sell = routes.routeFor(1328, 0);
    const outcome = classifyStablecoinSwapResult(
      { market: sell?.market as SpotMarket, side: "sell", price: "0.97515", size: "12.17" },
      { status: "filled", totalSz: "12.17", avgPx: "0.98" },
    );
    if (outcome.status !== "filled") throw new Error("expected filled");
    expect(outcome.sold.toFixed()).toBe("12.17");
    expect(outcome.bought.toFixed()).toBe("11.9266");
  });

  it("「could not immediately match」⇒ slippage（滑点 >1% 零成交，run-D）", () => {
    expect(
      classifyStablecoinSwapResult(order, {
        status: "error",
        error: "Order could not immediately match against any resting orders. asset=11115",
      }),
    ).toEqual({ status: "slippage" });
  });

  it("其余 HL 拒单 ⇒ rejected 并原样带 HL 原因", () => {
    expect(
      classifyStablecoinSwapResult(order, {
        status: "error",
        error: "Insufficient spot balance asset=11200",
      }),
    ).toEqual({ status: "rejected", error: "Insufficient spot balance asset=11200" });
  });

  it("传输不明 / 意外 resting ⇒ unknown（不引导重发）", () => {
    expect(classifyStablecoinSwapResult(order, { status: "unknown" })).toEqual({
      status: "unknown",
    });
    expect(classifyStablecoinSwapResult(order, { status: "resting" })).toEqual({
      status: "unknown",
    });
  });
});
