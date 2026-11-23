// Stablecoin Swap —— 稳定币互换的币对推导、下单参数、到手 / 手续费估算、成交结果分类（SIGLA-1013）。
//
// 契约来源：SIGLA-1010 spike FINDINGS（官方 Swap Stablecoins 弹窗 bundle 反混淆 + testnet 实签）。
// - 候选币 = 每网白名单（`NetworkConfig.getStablecoinSwapTokenIndices`，D1）；配对 / 方向 / stable 谓词由 spotMeta 推导；
//   显示名 = spotMeta L1 名经 `spotTokenDisplayName` 映射（TZERO / USDT0 → USDT，SIGLA-1019）。
// - 下单 = `FrontendMarket` IOC，保护限价 = mid × (1 ± 1%)，经 `roundToValidTick` 规整（buy floor / sell ceil，D3）。
// - 买 base 时 size 另加余额守卫 min(floor(amount/mid), floor(available/limitPx))（D5，防 MAX 附近成交价高于 mid
//   时花费超余额被拒）；守卫生效时「You receive approx.」随实际下单量收窄（官方仍按 floor(amount/mid) 展示）。
// - 「You receive approx.」按 mid、不扣费；Estimated Fee = 到手 × (HL taker × stable 折扣 + 卖侧 builder，D2)。
//   https://hyperliquid.gitbook.io/hyperliquid-docs/trading/fees（stable pair 80% lower taker fees）
//
// 全程 BigNumber；React-free。
import BigNumber from "bignumber.js";

import {
  BUILDER_FEE_RATE,
  safeBN,
  safeBNNullable,
  spotTokenDisplayName,
  type Network,
  type Numeric,
} from "@sigla/shared-kernel";

import type { SpotMarket } from "../entities/SpotMarket";

/** 候选币：白名单 token index + 显示名（L1 名经 Spot Token Display Name 映射）。 */
export interface StablecoinSwapTokenOption {
  readonly tokenIndex: number;
  readonly label: string;
}

/** (sell, buy) 落到的那个现货盘与下单方向（方向对 pair 的 base 而言）。 */
export interface StablecoinSwapRoute {
  readonly market: SpotMarket;
  readonly side: "buy" | "sell";
  /** base 也是 quote asset ⇒ HL stable pair，taker 费 ×0.2。 */
  readonly isStablePair: boolean;
}

/** 保护限价相对参考价的偏离（官方 `maxSlippage: 0.01`；文案「partially filled if slippage is >1%」）。 */
const SWAP_SLIPPAGE = new BigNumber("0.01");
/** stable pair 的 HL 费率系数（文档 Fee formula `scaleIfStablePair`）。 */
const STABLE_PAIR_FEE_SCALE = new BigNumber("0.2");
/** 最小 swap 价值（quote 币计；官方 `Minimum swap value is 10 {token}`，即 HL 现货最小名义额）。 */
export const STABLECOIN_SWAP_MIN_QUOTE_VALUE = new BigNumber(10);
/** HL 零成交 IOC 的拒单前缀（`iocCancelRejected`，FINDINGS §1 run-D）。 */
const NO_IMMEDIATE_MATCH = "Order could not immediately match against any resting orders";

/**
 * 白名单 × spotMeta → 可选 Sell / Buy 集合、(sell, buy) → route 映射与候选显示名。
 *
 * 只认**直接盘**（官方同口径：USDT↔USDZZ 在 testnet 只能经 DBLN 间接，故不出现）。
 * quote asset 判据 = 该 token 作任一现货盘的 quote——permissionless quote asset 的上线条件含 HYPE/QUOTE 盘
 * （https://hyperliquid.gitbook.io/hyperliquid-docs/hypercore/permissionless-spot-quote-assets），
 * 两网实测与官方 `HYPE/base 盘存在` 谓词逐个等价，且不用认 HYPE 的 token index。
 */
export class StablecoinSwapRoutes {
  readonly sellOptions: readonly StablecoinSwapTokenOption[];

  private readonly candidates: readonly StablecoinSwapTokenOption[];
  private readonly marketByPair = new Map<string, SpotMarket>();
  private readonly quoteAssets = new Set<number>();

  constructor(network: Network, whitelist: readonly number[], markets: ReadonlyArray<SpotMarket>) {
    const listed = new Set(whitelist);
    // token index → L1 名：白名单币作 base（`name`）或 quote（`quote`，USDC 只以 quote 身份出现）。
    const l1Names = new Map<number, string>();
    for (const market of markets) {
      l1Names.set(market.tokenIdx, market.name);
      l1Names.set(market.quoteTokenIdx, market.quote);
    }
    // spotMeta 里查不到名字的币必然无盘，下面的 sellOptions / buyOptionsFor 会把它滤掉。
    this.candidates = whitelist.flatMap((tokenIndex) => {
      const l1Name = l1Names.get(tokenIndex);
      return l1Name === undefined
        ? []
        : [{ tokenIndex, label: spotTokenDisplayName(network, tokenIndex, l1Name) }];
    });
    for (const market of markets) {
      this.quoteAssets.add(market.quoteTokenIdx);
      if (!listed.has(market.tokenIdx) || !listed.has(market.quoteTokenIdx)) continue;
      const key = pairKey(market.tokenIdx, market.quoteTokenIdx);
      if (!this.marketByPair.has(key)) this.marketByPair.set(key, market);
    }
    this.sellOptions = this.candidates.filter(
      (token) => this.buyOptionsFor(token.tokenIndex).length > 0,
    );
  }

  /** 选定 Sell 后的 Buy 候选：白名单序、排除 Sell 本身、只留有直接盘的。 */
  buyOptionsFor(sell: number): readonly StablecoinSwapTokenOption[] {
    return this.candidates.filter(
      (token) => token.tokenIndex !== sell && this.routeFor(sell, token.tokenIndex) !== undefined,
    );
  }

  /** sell 是 pair 的 base ⇒ 卖 base；sell 是 quote ⇒ 买 base。无直接盘 ⇒ undefined。 */
  routeFor(sell: number, buy: number): StablecoinSwapRoute | undefined {
    if (sell === buy) return undefined;
    const asBase = this.marketByPair.get(pairKey(sell, buy));
    if (asBase) return this.route(asBase, "sell");
    const asQuote = this.marketByPair.get(pairKey(buy, sell));
    return asQuote ? this.route(asQuote, "buy") : undefined;
  }

  /** 切 Sell 后 Buy 的落点：原 Buy 仍可达就保留，否则取首个候选（官方：Sell=USDC ⇒ USDT，否则 USDC）。 */
  resolveBuy(sell: number, currentBuy: number | undefined): number | undefined {
    const options = this.buyOptionsFor(sell);
    if (options.some((token) => token.tokenIndex === currentBuy)) return currentBuy;
    return options[0]?.tokenIndex;
  }

  /** token index → 候选显示名。 */
  labelFor(token: number): string | undefined {
    return this.candidates.find((option) => option.tokenIndex === token)?.label;
  }

  private route(market: SpotMarket, side: "buy" | "sell"): StablecoinSwapRoute {
    return { market, side, isStablePair: this.quoteAssets.has(market.tokenIdx) };
  }
}

/** 两级：markets 快照 → 白名单 → routes。 */
const routesCache = new WeakMap<object, WeakMap<object, StablecoinSwapRoutes>>();

/**
 * 按 (白名单, markets) 两个快照**身份**缓存：同一份 spotMeta 只建一次（与 `spotTokenDirectoryFor` 同策略）。
 * 白名单是 `NetworkConfig` 按网络冻结的常量、页面生命周期内恒等（网络亦恒定，ADR-0019），故身份已隐含网络；
 * markets 每次 meta 轮询才换身份。
 */
export function stablecoinSwapRoutesFor(
  network: Network,
  whitelist: readonly number[],
  markets: ReadonlyArray<SpotMarket>,
): StablecoinSwapRoutes {
  let byWhitelist = routesCache.get(markets);
  if (byWhitelist === undefined) {
    byWhitelist = new WeakMap();
    routesCache.set(markets, byWhitelist);
  }
  const cached = byWhitelist.get(whitelist);
  if (cached !== undefined) return cached;
  const routes = new StablecoinSwapRoutes(network, whitelist, markets);
  byWhitelist.set(whitelist, routes);
  return routes;
}

function pairKey(base: number, quote: number): string {
  return `${base}/${quote}`;
}

export type StablecoinSwapBlocker =
  | "routeUnavailable"
  | "amountRequired"
  | "amountInvalid"
  | "insufficientBalance"
  | "priceUnavailable"
  | "belowMinimum";

/** 可提交的下单参数（价已是合法 tick、量已对齐 lot）。 */
export interface StablecoinSwapOrder {
  readonly market: SpotMarket;
  readonly side: "buy" | "sell";
  readonly price: string;
  readonly size: string;
}

export interface StablecoinSwapQuote {
  /** 第一个挡住提交的原因；undefined ⇔ `order` 在场。 */
  readonly blocker: StablecoinSwapBlocker | undefined;
  readonly order: StablecoinSwapOrder | undefined;
  /** 预计到手（buy 币，按参考价、未扣费、floor 到 base szDecimals）；输入或价不可用时缺席。 */
  readonly receive: BigNumber | undefined;
  /** 预估手续费（buy 币）；费率未到时缺席，**不补 0**。 */
  readonly estimatedFee: BigNumber | undefined;
}

export interface QuoteStablecoinSwapInput {
  readonly route: StablecoinSwapRoute | undefined;
  readonly amountInput: string;
  /** Sell 币的 spot 可动用额（`SpotBalance.spotAvailable`；无余额行 = 0）。 */
  readonly available: BigNumber;
  /** 参考价 = 该盘 `midPx ?? markPx`（官方 `fastAssetCtxs.midPx ?? markPx`）。 */
  readonly referencePx: Numeric | null | undefined;
  /** HL 现货 taker 费率（`userSpotCrossRate × (1 − activeReferralDiscount)`，0-1 ratio）。 */
  readonly takerFeeRate: string | undefined;
}

function quoteOf(
  blocker: StablecoinSwapBlocker,
  estimate?: Pick<StablecoinSwapQuote, "receive" | "estimatedFee">,
): StablecoinSwapQuote {
  return {
    blocker,
    order: undefined,
    receive: estimate?.receive,
    estimatedFee: estimate?.estimatedFee,
  };
}

/** 本单适用费率 = HL taker × stable 折扣 + 卖侧 builder（builder 不打折、买侧不收，FINDINGS §4）。 */
function appliedFeeRate(route: StablecoinSwapRoute, takerFeeRate: string): BigNumber | undefined {
  const taker = safeBNNullable(takerFeeRate);
  if (taker === null || !taker.isFinite() || taker.isNegative()) return undefined;
  const hlRate = route.isStablePair ? taker.times(STABLE_PAIR_FEE_SCALE) : taker;
  return route.side === "sell" ? hlRate.plus(BUILDER_FEE_RATE) : hlRate;
}

/** 输入 → 下单参数 + 展示估算 + 第一个 blocker（FINDINGS §6 公式，D3 / D5 见文件头）。 */
export function quoteStablecoinSwap(input: QuoteStablecoinSwapInput): StablecoinSwapQuote {
  const { route } = input;
  if (route === undefined) return quoteOf("routeUnavailable");
  if (input.amountInput.trim() === "") return quoteOf("amountRequired");

  const lot = route.market.szDecimals;
  const parsed = safeBNNullable(input.amountInput.trim());
  if (parsed === null || !parsed.isFinite()) return quoteOf("amountInvalid");
  const amount = parsed.decimalPlaces(lot, BigNumber.ROUND_FLOOR);
  if (!amount.isGreaterThan(0)) return quoteOf("amountInvalid");

  const mid = safeBNNullable(input.referencePx ?? null);
  if (mid === null || !mid.isFinite() || !mid.isGreaterThan(0)) {
    return quoteOf(
      amount.isGreaterThan(input.available) ? "insufficientBalance" : "priceUnavailable",
    );
  }

  const isBuy = route.side === "buy";
  const limitPx = safeBN(
    route.market.roundToValidTick(
      mid.times(isBuy ? BigNumber(1).plus(SWAP_SLIPPAGE) : BigNumber(1).minus(SWAP_SLIPPAGE)),
      route.side,
    ),
  );
  // 买 base：官方 size = floor(amount / mid)；Sigla 另加余额守卫（D5），只在 MAX 附近生效。
  const size = isBuy
    ? BigNumber.min(
        amount.div(mid).decimalPlaces(lot, BigNumber.ROUND_FLOOR),
        BigNumber.max(input.available, 0).div(limitPx).decimalPlaces(lot, BigNumber.ROUND_FLOOR),
      )
    : amount;
  const receive = isBuy
    ? amount.div(mid).decimalPlaces(lot, BigNumber.ROUND_FLOOR)
    : amount.times(mid).decimalPlaces(lot, BigNumber.ROUND_FLOOR);
  const insufficient = amount.isGreaterThan(input.available);
  // 余额不足时没有订单可言，到手按官方口径展示；可提交时到手 = 实际下单量（守卫生效即随之收窄）。
  const orderReceive = isBuy && !insufficient ? BigNumber.min(receive, size) : receive;
  const feeRate =
    input.takerFeeRate === undefined ? undefined : appliedFeeRate(route, input.takerFeeRate);
  const estimate = {
    receive: orderReceive,
    estimatedFee: feeRate === undefined ? undefined : orderReceive.times(feeRate),
  };

  if (insufficient) return quoteOf("insufficientBalance", estimate);
  const quoteValue = isBuy ? amount : receive;
  if (quoteValue.isLessThan(STABLECOIN_SWAP_MIN_QUOTE_VALUE) || !size.isGreaterThan(0)) {
    return quoteOf("belowMinimum", estimate);
  }
  return {
    blocker: undefined,
    order: {
      market: route.market,
      side: route.side,
      price: limitPx.toFixed(),
      size: size.toFixed(),
    },
    ...estimate,
  };
}

/** MAX = floor(Sell 币 spot 可动用额, base szDecimals)；无盘时 undefined。 */
export function stablecoinSwapMaxAmount(
  route: StablecoinSwapRoute | undefined,
  available: BigNumber,
): BigNumber | undefined {
  if (route === undefined) return undefined;
  return BigNumber.max(available, 0).decimalPlaces(route.market.szDecimals, BigNumber.ROUND_FLOOR);
}

/**
 * swap 成交结果。`sold` / `bought` 是撮合口径的毛额（**未扣费**；fee 以 buy 币计、只在 fill 上——回执不带，
 * 壳文案须标明「未扣费」而不是冒充实收）。
 * - `partial`：保护限价以内的档位吃完、剩余已撤（HL 回执仍是 `filled`，须比 `totalSz` 与下单量）。
 * - `slippage`：零成交（第一档就越过保护限价）。
 * - `unknown`：传输结果不明——**不得引导重发**，去权威余额核实。
 */
export type StablecoinSwapOutcome =
  | {
      readonly status: "filled";
      readonly sold: BigNumber;
      readonly bought: BigNumber;
      readonly avgPx: BigNumber;
    }
  | {
      readonly status: "partial";
      readonly sold: BigNumber;
      readonly bought: BigNumber;
      readonly avgPx: BigNumber;
      readonly filledSize: BigNumber;
      readonly requestedSize: BigNumber;
    }
  | { readonly status: "slippage" }
  | { readonly status: "rejected"; readonly error: string }
  | { readonly status: "unknown" };

/** 下单回执的最小结构（`PlaceSpotOrderResult` 结构性满足）。 */
export interface StablecoinSwapOrderReceipt {
  readonly status: "resting" | "filled" | "error" | "unknown";
  readonly totalSz?: string;
  readonly avgPx?: string;
  readonly error?: string;
}

export function classifyStablecoinSwapResult(
  order: StablecoinSwapOrder,
  receipt: StablecoinSwapOrderReceipt,
): StablecoinSwapOutcome {
  if (receipt.status === "error") {
    const error = receipt.error ?? "";
    return error.startsWith(NO_IMMEDIATE_MATCH)
      ? { status: "slippage" }
      : { status: "rejected", error };
  }
  // FrontendMarket 是 IOC，不会挂单；真出现 resting 说明语义不在预期内，按「不明」让用户核实。
  if (receipt.status !== "filled") return { status: "unknown" };

  const filledSize = safeBN(receipt.totalSz);
  const avgPx = safeBN(receipt.avgPx);
  const quoteAmount = filledSize.times(avgPx);
  const legs =
    order.side === "buy"
      ? { sold: quoteAmount, bought: filledSize }
      : { sold: filledSize, bought: quoteAmount };
  const requestedSize = safeBN(order.size);
  return filledSize.isLessThan(requestedSize)
    ? { status: "partial", ...legs, avgPx, filledSize, requestedSize }
    : { status: "filled", ...legs, avgPx };
}
