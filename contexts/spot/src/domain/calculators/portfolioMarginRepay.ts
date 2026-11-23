// Portfolio Margin Repay —— PM 账户「卖出另一现货资产还款」的候选、可用额、下单量与手续费估算（SIGLA-1003）。
//
// 契约来源：官方 bundle `config-*.js` 组件 `r3` + `ice` + `Q8` + `IZ`（docs/spikes/earn-borrow-lend/FINDINGS.md
// 「Portfolio Margin 卖币还款」）。PM 下借款自动发生、手动 borrowLend 关闭，还款 = 现货市价单把卖出资产换成债务 token：
// https://hyperliquid.gitbook.io/hyperliquid-docs/trading/portfolio-margin
//
// 与官方的偏离：本单适用费率 = HL taker × stable 折扣 + **卖侧 builder**（Sigla 注入 builder code，官方无），
// 100% 缓冲与 Estimated Fee 同口径计入，保证全额还款不因 builder 费残债。
//
// 全程 BigNumber；React-free。价格规整（`roundToValidTick`）留给提交侧。
import BigNumber from "bignumber.js";

import { BUILDER_FEE_RATE, safeBNNullable } from "@sigla/shared-kernel";
import { effectiveMarketSlippageRate } from "@sigla/trading-kernel";

import type { SpotBalance } from "../entities/SpotBalance";
import type { SpotMarket } from "../entities/SpotMarket";

/** stable pair 的 HL 费率系数（文档 Fee formula `scaleIfStablePair`，官方 bundle `o8 = 0.2`）。 */
const STABLE_PAIR_FEE_SCALE = new BigNumber("0.2");
/** 官方 `Q8`：PM 卖出资产可用额按债务折算的放大系数。 */
const SUPPLIED_DEBT_COVERAGE = new BigNumber("1.02");
/** HL 现货最小名义额（官方 `fe < 10` 禁用；quote 币计）。 */
export const PORTFOLIO_MARGIN_REPAY_MIN_QUOTE_VALUE = new BigNumber(10);
/** 官方 `h3(...) ?? 2`：交易对 base 精度缺省。 */
const DEFAULT_SIZE_DECIMALS = 2;
/** 数量输入框小数位（官方 `nDecimals: 2`）。 */
export const PORTFOLIO_MARGIN_REPAY_AMOUNT_DECIMALS = 2;
const HUNDRED = new BigNumber(100);
const ONE = new BigNumber(1);
const ZERO = new BigNumber(0);

/** 一笔 PM 借款（Spot 余额行带 `borrowed` 且 > 0）。 */
export interface PortfolioMarginDebt {
  readonly token: number;
  readonly label: string;
  readonly borrowed: BigNumber;
}

/** (卖出资产, 债务 token) 落到的直接现货盘；`side` 对 pair 的 base 而言。 */
export interface PortfolioMarginRepayRoute {
  readonly market: SpotMarket;
  /** `sell` = 卖出资产是 base（卖 base 换债务）；`buy` = 债务是 base（用卖出资产买债务）。 */
  readonly side: "buy" | "sell";
  /** base 也是 quote asset ⇒ HL stable pair，taker 费 ×0.2。 */
  readonly isStablePair: boolean;
}

/** Asset to Sell 下拉项（官方按 USD 值降序）。 */
export interface PortfolioMarginSellOption {
  readonly token: number;
  readonly label: string;
  /** 官方 `Q8` 可用额（未截断）。 */
  readonly available: BigNumber;
  /** `available × USDC mark`；缺价按 0（官方 `Eg` 缺价返回 0）。 */
  readonly usdValue: BigNumber;
  readonly route: PortfolioMarginRepayRoute;
}

/** 数量输入：滑块百分比，或手输（手输优先，官方 `x ?? percent`）。 */
export type PortfolioMarginRepayAmountInput =
  | { readonly kind: "percent"; readonly percent: number }
  | { readonly kind: "exact"; readonly input: string };

export type PortfolioMarginRepayBlocker =
  | "noDebt"
  | "noSellAsset"
  | "amountRequired"
  | "amountInvalid"
  | "priceUnavailable"
  | "insufficientBalance"
  | "belowMinimum";

/** 未规整价格的下单意图；提交侧按 mid + 用户滑点出保护限价。 */
export interface PortfolioMarginRepayOrderIntent {
  readonly market: SpotMarket;
  readonly side: "buy" | "sell";
  readonly size: string;
}

export interface PortfolioMarginRepayQuote {
  readonly debts: ReadonlyArray<PortfolioMarginDebt>;
  readonly debt: PortfolioMarginDebt | undefined;
  readonly sellOptions: ReadonlyArray<PortfolioMarginSellOption>;
  readonly sell: PortfolioMarginSellOption | undefined;
  /** 本次还款额（债务 token 计）。 */
  readonly repayAmount: BigNumber;
  /** 滑块显示的百分比（手输时回推 `min(100, x / borrowed × 100)`）。 */
  readonly percent: number;
  /** Available Balance 行：`Q8` 按交易对 base 精度向下截断（官方同，卖出资产是 quote 时亦然）。 */
  readonly availableBalance: BigNumber | undefined;
  /** Estimated Amount to Sell；数量 / 价缺失时缺席。 */
  readonly estimatedAmountToSell: BigNumber | undefined;
  /** Estimated Amount to Sell 的展示精度（官方 `isBuy ? 2 : baseSz`）。 */
  readonly amountToSellDecimals: number;
  /** Estimated Fee（债务 token 计）；费率未到时缺席，**不补 0**。 */
  readonly estimatedFee: BigNumber | undefined;
  /** 第一个挡住提交的原因；undefined ⇔ `order` 在场。 */
  readonly blocker: PortfolioMarginRepayBlocker | undefined;
  readonly order: PortfolioMarginRepayOrderIntent | undefined;
}

export interface QuotePortfolioMarginRepayInput {
  readonly markets: ReadonlyArray<SpotMarket>;
  readonly balances: ReadonlyArray<SpotBalance>;
  /** reserve oracle 价（`allBorrowLendReserveStates`）；官方 `Q8` 缺 reserve 时不放大可用额。 */
  readonly oraclePxFor: (token: number) => BigNumber | undefined;
  /** token → USDC mark（排序用）；缺价 undefined。 */
  readonly usdcMarkFor: (token: number) => BigNumber | undefined;
  /** 用户选中的债务 / 卖出资产；未选或已不可达时回落首项（官方默认同）。 */
  readonly debtToken: number | undefined;
  readonly sellToken: number | undefined;
  readonly amount: PortfolioMarginRepayAmountInput;
  /** 交易对 mid（官方 `allMids[coin]`）。 */
  readonly mid: string | null | undefined;
  /** HL 现货 taker 费率（已含 referral 折扣，0-1 ratio）。 */
  readonly takerFeeRate: string | undefined;
  /** 用户 Max Slippage（bps）；100% 缓冲用。 */
  readonly maxSlippageBps: number;
}

/** 官方 `IZ`：只认直接盘；sell/debt ⇒ 卖 base，debt/sell ⇒ 买 base。 */
function routeFor(
  markets: ReadonlyArray<SpotMarket>,
  quoteAssets: ReadonlySet<number>,
  sell: number,
  debt: number,
): PortfolioMarginRepayRoute | undefined {
  const asBase = markets.find(
    (market) => market.tokenIdx === sell && market.quoteTokenIdx === debt,
  );
  const market =
    asBase ??
    markets.find((candidate) => candidate.tokenIdx === debt && candidate.quoteTokenIdx === sell);
  if (market === undefined) return undefined;
  return {
    market,
    side: asBase === undefined ? "buy" : "sell",
    isStablePair: quoteAssets.has(market.tokenIdx),
  };
}

/**
 * 官方 `Q8`：`a = total − hold`；PM 下卖出行有 `supplied`、债务行有 `borrowed`、两者 oracle 都在时
 * `a = max(a, min(borrowed × debtPx / sellPx × 1.02, supplied))`。
 */
export function calculatePortfolioMarginSellAvailable(input: {
  readonly sell: SpotBalance;
  readonly debtBorrowed: BigNumber | null;
  readonly sellOraclePx: BigNumber | undefined;
  readonly debtOraclePx: BigNumber | undefined;
}): BigNumber {
  const base = input.sell.available;
  const { debtBorrowed, sellOraclePx, debtOraclePx } = input;
  const supplied = input.sell.supplied;
  if (
    supplied === null ||
    debtBorrowed === null ||
    sellOraclePx === undefined ||
    debtOraclePx === undefined ||
    !sellOraclePx.isGreaterThan(0)
  ) {
    return base;
  }
  const covered = debtBorrowed.times(debtOraclePx).div(sellOraclePx).times(SUPPLIED_DEBT_COVERAGE);
  if (!covered.isFinite()) return base;
  return BigNumber.max(base, BigNumber.min(covered, supplied));
}

/** 本单适用费率 = HL taker × stable 折扣 + 卖侧 builder（与 stablecoin swap 同口径）。 */
function appliedFeeRate(
  route: PortfolioMarginRepayRoute,
  takerFeeRate: string | undefined,
): BigNumber | undefined {
  const taker = takerFeeRate === undefined ? null : safeBNNullable(takerFeeRate);
  if (taker === null || !taker.isFinite() || taker.isNegative()) return undefined;
  const hlRate = route.isStablePair ? taker.times(STABLE_PAIR_FEE_SCALE) : taker;
  return route.side === "sell" ? hlRate.plus(BUILDER_FEE_RATE) : hlRate;
}

function resolveAmount(
  amount: PortfolioMarginRepayAmountInput,
  borrowed: BigNumber,
): { readonly value: BigNumber | undefined; readonly percent: number; readonly full: boolean } {
  if (amount.kind === "percent") {
    const percent = Math.min(100, Math.max(0, amount.percent));
    return {
      value: borrowed.times(percent).div(HUNDRED),
      percent,
      full: amount.percent >= 100,
    };
  }
  const trimmed = amount.input.trim();
  if (trimmed === "") return { value: ZERO, percent: 0, full: false };
  const parsed = safeBNNullable(trimmed);
  if (parsed === null || !parsed.isFinite() || parsed.isNegative()) {
    return { value: undefined, percent: 0, full: false };
  }
  const ratio = borrowed.isGreaterThan(0)
    ? BigNumber.min(HUNDRED, parsed.div(borrowed).times(HUNDRED))
    : ZERO;
  return { value: parsed, percent: ratio.toNumber(), full: false };
}

export function quotePortfolioMarginRepay(
  input: QuotePortfolioMarginRepayInput,
): PortfolioMarginRepayQuote {
  const debts: PortfolioMarginDebt[] = input.balances.flatMap((balance) =>
    balance.borrowed !== null && balance.borrowed.isGreaterThan(0)
      ? [{ token: balance.token, label: balance.displayName, borrowed: balance.borrowed }]
      : [],
  );
  const debt = debts.find((candidate) => candidate.token === input.debtToken) ?? debts[0];
  const empty = (blocker: PortfolioMarginRepayBlocker): PortfolioMarginRepayQuote => ({
    debts,
    debt,
    sellOptions: [],
    sell: undefined,
    repayAmount: ZERO,
    percent: 0,
    availableBalance: undefined,
    estimatedAmountToSell: undefined,
    amountToSellDecimals: DEFAULT_SIZE_DECIMALS,
    estimatedFee: undefined,
    blocker,
    order: undefined,
  });
  if (debt === undefined) return empty("noDebt");

  const quoteAssets = new Set(input.markets.map((market) => market.quoteTokenIdx));
  const debtBalance = input.balances.find((balance) => balance.token === debt.token);
  const debtOraclePx = input.oraclePxFor(debt.token);
  const sellOptions = input.balances
    .flatMap((balance): PortfolioMarginSellOption[] => {
      if (!balance.total.isGreaterThan(0) || balance.token === debt.token) return [];
      const route = routeFor(input.markets, quoteAssets, balance.token, debt.token);
      if (route === undefined) return [];
      const available = calculatePortfolioMarginSellAvailable({
        sell: balance,
        debtBorrowed: debtBalance?.borrowed ?? null,
        sellOraclePx: input.oraclePxFor(balance.token),
        debtOraclePx,
      });
      const mark = input.usdcMarkFor(balance.token);
      return [
        {
          token: balance.token,
          label: balance.displayName,
          available,
          usdValue: mark === undefined ? ZERO : available.times(mark),
          route,
        },
      ];
    })
    // 稳定排序：同值保持余额行顺序。
    .sort((left, right) => right.usdValue.comparedTo(left.usdValue) ?? 0);
  const sell = sellOptions.find((option) => option.token === input.sellToken) ?? sellOptions[0];

  const amount = resolveAmount(input.amount, debt.borrowed);
  const base = {
    debts,
    debt,
    sellOptions,
    sell,
    repayAmount: amount.value ?? ZERO,
    percent: amount.percent,
  };
  if (sell === undefined) return { ...empty("noSellAsset"), ...base };

  const { route } = sell;
  const sizeDecimals = route.market.szDecimals;
  const amountToSellDecimals = route.side === "buy" ? 2 : sizeDecimals;
  const availableBalance = sell.available.decimalPlaces(sizeDecimals, BigNumber.ROUND_FLOOR);
  const feeRate = appliedFeeRate(route, input.takerFeeRate);
  const display = {
    ...base,
    availableBalance,
    amountToSellDecimals,
    estimatedFee:
      feeRate === undefined || amount.value === undefined || !amount.value.isGreaterThan(0)
        ? undefined
        : amount.value.times(feeRate),
  };
  const blocked = (
    blocker: PortfolioMarginRepayBlocker,
    estimatedAmountToSell?: BigNumber,
  ): PortfolioMarginRepayQuote => ({
    ...display,
    estimatedAmountToSell,
    blocker,
    order: undefined,
  });

  if (amount.value === undefined) return blocked("amountInvalid");
  if (!amount.value.isGreaterThan(0)) return blocked("amountRequired");
  const mid = safeBNNullable(input.mid ?? null);
  if (mid === null || !mid.isFinite() || !mid.isGreaterThan(0)) {
    return blocked("priceUnavailable");
  }

  // 官方 `ice`：100%（滑块拉满且未手输）乘 `1 + fee + maxSlippage` 并向上取整，否则乘 1 向下截断。
  const slippage = effectiveMarketSlippageRate("buy", input.maxSlippageBps);
  const buffer = amount.full ? ONE.plus(feeRate ?? ZERO).plus(slippage) : ONE;
  const rounding = amount.full ? BigNumber.ROUND_CEIL : BigNumber.ROUND_FLOOR;
  const isBuy = route.side === "buy";
  const size = isBuy
    ? amount.value.times(buffer).decimalPlaces(sizeDecimals, rounding)
    : amount.value.times(buffer).div(mid).decimalPlaces(sizeDecimals, rounding);
  const quoteValue = isBuy ? size.times(mid) : amount.value;
  const amountToSell = isBuy ? quoteValue : size;
  const estimatedAmountToSell = amountToSell.isGreaterThan(0) ? amountToSell : undefined;

  if (amountToSell.isGreaterThan(sell.available)) {
    return blocked("insufficientBalance", estimatedAmountToSell);
  }
  if (quoteValue.isLessThan(PORTFOLIO_MARGIN_REPAY_MIN_QUOTE_VALUE) || !size.isGreaterThan(0)) {
    return blocked("belowMinimum", estimatedAmountToSell);
  }
  return {
    ...display,
    estimatedAmountToSell,
    blocker: undefined,
    order: { market: route.market, side: route.side, size: size.toFixed() },
  };
}
