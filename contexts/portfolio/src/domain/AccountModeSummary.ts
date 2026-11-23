import BigNumber from "bignumber.js";

// 不 import `@sigla/account` / `@sigla/perps` / `@sigla/spot`：本文件经 `@sigla/portfolio/server` 门进
// Worker，三者的 `.` 门都会把 React 拖进 bundle。下面三个输入口按本层真读的字段结构性重述，
// 跨 context 拼装归消费方（壳的 projection / `contexts/bot` application，SIGLA-1651）。

/**
 * HL `userAbstraction` 读态，与 `@sigla/account` 的 `AccountAbstractionMode` 同一集合。
 * 漂移由 typecheck 兜：projection 把 account 的值直接传进来，那边多一个值这里就编不过。
 */
export type AccountModeSummaryMode =
  "unifiedAccount" | "portfolioMargin" | "disabled" | "default" | "dexAbstraction";

/** collateral token → USDC 的折算口；spot 的 `SpotUsdcValuation` 结构性满足。 */
export interface AccountModeSummaryValuation {
  markFor(token: number): BigNumber | undefined;
}

/** 单个 Perp DEX 本层读到的风险字段；perps 的 `PerpsDexAccountRisk` 结构性满足。 */
export interface AccountModeSummaryDexRisk {
  readonly collateralToken: number | undefined;
  readonly marginSummary: { readonly accountValue: BigNumber };
  readonly crossMarginSummary: {
    readonly accountValue: BigNumber;
    readonly totalNotionalPosition: BigNumber;
  };
  readonly crossMaintenanceMargin: BigNumber;
  readonly isolatedMargin: BigNumber;
  readonly positions: ReadonlyArray<{ readonly unrealizedPnl: BigNumber }>;
}

export interface TradePortfolioBalanceInput {
  readonly token: number;
  readonly total: BigNumber;
}

export interface TradePortfolioOutcomeMarkInput {
  readonly token: number;
  readonly quoteToken: number;
  /** Outcome share 以 quote token 计价的官方 mark；缺省即不可估值。 */
  readonly markPx: BigNumber | undefined;
}

export interface TradePortfolioValueInput {
  readonly balances: ReadonlyArray<TradePortfolioBalanceInput>;
  /** spot→USDC 折算口（ADR-0129 决策 1）：本层只问「一个 token 值多少 USDC」，拿不到市场数组。 */
  readonly valuation: AccountModeSummaryValuation;
  /** Outcome context 已在协议边界排除 fallback，仅发布可估值的 named outcome marks。 */
  readonly outcomeMarks: ReadonlyArray<TradePortfolioOutcomeMarkInput>;
}

/**
 * HL Trade 的 Portfolio Value：只估值 Spot/unified balances，不接受 Vault equity 输入。
 * 普通 Spot 折算走 {@link AccountModeSummaryValuation}；Outcome 只认非 fallback 的官方 mark。
 */
export function buildTradePortfolioValue(input: TradePortfolioValueInput): BigNumber {
  const outcomeMarks = new Map(input.outcomeMarks.map((mark) => [mark.token, mark]));

  return input.balances.reduce((total, balance) => {
    const outcome = outcomeMarks.get(balance.token);
    if (outcome !== undefined) {
      // quote token 走与 spot 余额同一条折算路径（直报价优先、至多一跳），不另开直报价专用表。
      const quoteMark = input.valuation.markFor(outcome.quoteToken);
      return outcome.markPx === undefined || quoteMark === undefined
        ? total
        : total.plus(balance.total.multipliedBy(outcome.markPx).multipliedBy(quoteMark));
    }

    const mark = input.valuation.markFor(balance.token);
    return mark === undefined ? total : total.plus(balance.total.multipliedBy(mark));
  }, new BigNumber(0));
}

interface UnifiedAccountModeSummary {
  readonly kind: "unified";
  readonly portfolioValueUsdc: BigNumber | undefined;
  readonly unifiedAccountRatio: BigNumber | undefined;
  readonly unifiedAccountRiskLevel: "normal" | "high" | undefined;
  readonly unrealizedPnlUsdc: BigNumber | undefined;
  readonly perpsMaintenanceMarginUsdc: BigNumber | undefined;
  readonly unifiedAccountLeverage: BigNumber | undefined;
}

interface PortfolioMarginAccountModeSummary {
  readonly kind: "portfolioMargin";
  readonly portfolioMarginRatio: BigNumber | undefined;
  readonly portfolioMarginRiskLevel: "normal" | "high" | undefined;
  readonly portfolioValueUsdc: BigNumber | undefined;
  readonly unrealizedPnlUsdc: BigNumber | undefined;
  readonly borrowCapUsed: BigNumber | undefined;
  readonly perpsMaintenanceMarginUsdc: BigNumber | undefined;
  readonly portfolioAccountLeverage: BigNumber | undefined;
}

interface ManualAccountModeSummary {
  readonly kind: "manual";
  readonly spotEquityUsdc: BigNumber | undefined;
  readonly perpsEquityUsdc: BigNumber | undefined;
  readonly perpsBalanceUsdc: BigNumber | undefined;
  readonly unrealizedPnlUsdc: BigNumber | undefined;
  readonly crossMarginRatio: BigNumber | undefined;
  readonly crossMarginRiskLevel: "normal" | "high" | undefined;
  readonly maintenanceMarginUsdc: BigNumber | undefined;
  readonly crossAccountLeverage: BigNumber | undefined;
}

export type ReadyAccountModeSummary =
  UnifiedAccountModeSummary | PortfolioMarginAccountModeSummary | ManualAccountModeSummary;

export type AccountModeSummary =
  { readonly kind: "loading" } | { readonly kind: "unavailable" } | ReadyAccountModeSummary;

/**
 * [[Trading Equity]] 分量随账户模式而异，与 `PortfolioOverview.buildTradingEquity` 同一原则
 * （Unified/Portfolio Margin 取 Portfolio Value；Manual 取 Spot + Perps 两段权益之和）——
 * SIGLA-793 合成 Account 屏的 [[Total Equity]] 时复用同一份判据，保证与 Home 屏逐位相等。
 */
export function tradingEquityFromAccountModeSummary(
  summary: ReadyAccountModeSummary,
): BigNumber | undefined {
  if (summary.kind === "manual") {
    if (summary.spotEquityUsdc === undefined || summary.perpsEquityUsdc === undefined) {
      return undefined;
    }
    return summary.spotEquityUsdc.plus(summary.perpsEquityUsdc);
  }
  return summary.portfolioValueUsdc;
}

/**
 * 账户卡同口径的「保证金率」：Manual 取 cross margin ratio、Portfolio Margin 取 portfolio margin ratio、
 * Unified 取 unified account ratio——三者都是本模块 `accountRatioRiskLevel` 判风险档的那个比率。
 * 服务端条件 `margin_ratio`（SIGLA-1649）与 App 账户卡共用这一份选择，不在消费方各自 switch。
 */
export function marginRatioFromAccountModeSummary(
  summary: ReadyAccountModeSummary,
): BigNumber | undefined {
  if (summary.kind === "manual") return summary.crossMarginRatio;
  if (summary.kind === "portfolioMargin") return summary.portfolioMarginRatio;
  return summary.unifiedAccountRatio;
}

export interface PerpsAccountModeSummaryInput {
  readonly dexes: ReadonlyArray<AccountModeSummaryDexRisk>;
  /** collateral token → USDC 的折算口；与 {@link TradePortfolioValueInput} 同一份。 */
  readonly valuation: AccountModeSummaryValuation;
  /** Spot/unified 的完整余额；undefined 表示该 slice 尚不可用。 */
  readonly collateralBalances?: ReadonlyArray<TradePortfolioBalanceInput>;
}

export interface PortfolioMarginSummaryInput {
  readonly portfolioMarginRatio: BigNumber | undefined;
  readonly usdcToken: number | undefined;
  readonly portfolioBorrowRatios: ReadonlyMap<number, BigNumber>;
  readonly lendingSupplies?: ReadonlyArray<{
    readonly token: number;
    readonly oraclePx: BigNumber;
    readonly ltv: BigNumber;
  }>;
}

interface AggregatedPerpsAccountRisk {
  readonly accountValueUsdc: BigNumber;
  readonly crossAccountValueUsdc: BigNumber;
  readonly crossNotionalUsdc: BigNumber;
  readonly maintenanceMarginUsdc: BigNumber;
  readonly unrealizedPnlUsdc: BigNumber;
}

/**
 * 全 DEX 风险按 collateral mark 折成 USDC，**单趟遍历出全部 5 个字段**（ADR-0129 决策 3）。
 *
 * 五个字段共享同一组前置条件（collateral token 已知 + 该 token 可估值），任一不满足整份不可用——
 * 故分成 5 趟只是把同一份遍历与同一次查价重复 5 遍，不会让任何单个字段更可得。
 */
function aggregatePerpsAccountRisk(
  input: PerpsAccountModeSummaryInput | undefined,
): AggregatedPerpsAccountRisk | undefined {
  if (input === undefined) return undefined;

  let accountValueUsdc = new BigNumber(0);
  let crossAccountValueUsdc = new BigNumber(0);
  let crossNotionalUsdc = new BigNumber(0);
  let maintenanceMarginUsdc = new BigNumber(0);
  let unrealizedPnlUsdc = new BigNumber(0);

  for (const dex of input.dexes) {
    if (dex.collateralToken === undefined) return undefined;
    const mark = input.valuation.markFor(dex.collateralToken);
    if (mark === undefined) return undefined;

    accountValueUsdc = accountValueUsdc.plus(dex.marginSummary.accountValue.multipliedBy(mark));
    crossAccountValueUsdc = crossAccountValueUsdc.plus(
      dex.crossMarginSummary.accountValue.multipliedBy(mark),
    );
    crossNotionalUsdc = crossNotionalUsdc.plus(
      dex.crossMarginSummary.totalNotionalPosition.multipliedBy(mark),
    );
    maintenanceMarginUsdc = maintenanceMarginUsdc.plus(
      dex.crossMaintenanceMargin.multipliedBy(mark),
    );
    for (const position of dex.positions) {
      unrealizedPnlUsdc = unrealizedPnlUsdc.plus(position.unrealizedPnl.multipliedBy(mark));
    }
  }

  return {
    accountValueUsdc,
    crossAccountValueUsdc,
    crossNotionalUsdc,
    maintenanceMarginUsdc,
    unrealizedPnlUsdc,
  };
}

function divideKnownValues(
  numerator: BigNumber | undefined,
  denominator: BigNumber | undefined,
): BigNumber | undefined {
  if (numerator === undefined || denominator === undefined) return undefined;
  if (denominator.isZero()) return new BigNumber(0);
  return numerator.dividedBy(denominator);
}

/**
 * 带 collateral 余额索引的 perps 视图：余额按 token 索引**建一次**，三处派生共用。
 * `undefined` = spot 余额那一片还没到，依赖它的字段整片不可用。
 */
interface PerpsCollateralView {
  readonly dexes: ReadonlyArray<AccountModeSummaryDexRisk>;
  readonly valuation: AccountModeSummaryValuation;
  readonly balanceByToken: ReadonlyMap<number, BigNumber>;
}

function collateralViewOf(
  input: PerpsAccountModeSummaryInput | undefined,
): PerpsCollateralView | undefined {
  if (input?.collateralBalances === undefined) return undefined;
  const balanceByToken = new Map<number, BigNumber>();
  for (const balance of input.collateralBalances) balanceByToken.set(balance.token, balance.total);
  return { dexes: input.dexes, valuation: input.valuation, balanceByToken };
}

/** 全 DEX 的 collateral token 集合；任一 dex 的 collateral 未知即整片不可用。 */
function collateralTokensOf(
  dexes: ReadonlyArray<AccountModeSummaryDexRisk>,
): ReadonlySet<number> | undefined {
  const tokens = new Set<number>();
  for (const dex of dexes) {
    if (dex.collateralToken === undefined) return undefined;
    tokens.add(dex.collateralToken);
  }
  return tokens;
}

/** 这些 token 的 collateral 余额折成 USDC 合计；任一 token 缺价即整片不可用（零余额不查价）。 */
function collateralValueUsdc(
  collateral: PerpsCollateralView,
  tokens: ReadonlySet<number>,
): BigNumber | undefined {
  let total = new BigNumber(0);
  for (const token of tokens) {
    const balance = collateral.balanceByToken.get(token) ?? new BigNumber(0);
    if (balance.isZero()) continue;
    const mark = collateral.valuation.markFor(token);
    if (mark === undefined) return undefined;
    total = total.plus(balance.multipliedBy(mark));
  }
  return total;
}

function buildUnifiedAccountRatio(
  collateral: PerpsCollateralView | undefined,
): BigNumber | undefined {
  if (collateral === undefined) return undefined;

  const maintenanceByToken = new Map<number, BigNumber>();
  const isolatedMarginByToken = new Map<number, BigNumber>();
  for (const dex of collateral.dexes) {
    if (dex.collateralToken === undefined) return undefined;
    maintenanceByToken.set(
      dex.collateralToken,
      (maintenanceByToken.get(dex.collateralToken) ?? new BigNumber(0)).plus(
        dex.crossMaintenanceMargin,
      ),
    );
    isolatedMarginByToken.set(
      dex.collateralToken,
      (isolatedMarginByToken.get(dex.collateralToken) ?? new BigNumber(0)).plus(dex.isolatedMargin),
    );
  }

  let maximumRatio: BigNumber | undefined;
  for (const [token, maintenance] of maintenanceByToken) {
    const availableCollateral = (collateral.balanceByToken.get(token) ?? new BigNumber(0)).minus(
      isolatedMarginByToken.get(token) ?? new BigNumber(0),
    );
    if (!availableCollateral.isGreaterThan(0)) continue;
    const ratio = maintenance.dividedBy(availableCollateral);
    if (maximumRatio === undefined || ratio.isGreaterThan(maximumRatio)) maximumRatio = ratio;
  }
  return maximumRatio?.isGreaterThan(1) ? new BigNumber(1) : maximumRatio;
}

function accountRatioRiskLevel(ratio: BigNumber | undefined): "normal" | "high" | undefined {
  if (ratio === undefined) return undefined;
  return ratio.isGreaterThan("0.8") ? "high" : "normal";
}

function buildUnifiedAccountLeverage(
  collateral: PerpsCollateralView | undefined,
  crossNotionalUsdc: BigNumber | undefined,
): BigNumber | undefined {
  if (collateral === undefined || crossNotionalUsdc === undefined) return undefined;

  const collateralTokens = collateralTokensOf(collateral.dexes);
  if (collateralTokens === undefined) return undefined;

  const collateralBalanceUsdc = collateralValueUsdc(collateral, collateralTokens);
  if (collateralBalanceUsdc === undefined || !collateralBalanceUsdc.isGreaterThan(0)) {
    return undefined;
  }

  return BigNumber.maximum(crossNotionalUsdc.dividedBy(collateralBalanceUsdc), 0);
}

const LEVERAGE_DENOMINATOR_EPSILON = new BigNumber("0.00000001");

function buildPortfolioAccountLeverage(
  collateral: PerpsCollateralView | undefined,
  crossNotionalUsdc: BigNumber | undefined,
  portfolioMargin: PortfolioMarginSummaryInput | undefined,
): BigNumber | undefined {
  if (
    collateral === undefined ||
    crossNotionalUsdc === undefined ||
    portfolioMargin?.lendingSupplies === undefined
  ) {
    return undefined;
  }

  const collateralTokens = collateralTokensOf(collateral.dexes);
  if (collateralTokens === undefined) return undefined;

  const collateralBalanceUsdc = collateralValueUsdc(collateral, collateralTokens);
  if (collateralBalanceUsdc === undefined) return undefined;

  // collateral 之外的 supply 按 LTV 折价计入分母（collateral 已按全额计过，不重复）。
  let ltvAdjustedPortfolioValue = collateralBalanceUsdc;
  for (const supply of portfolioMargin.lendingSupplies) {
    if (collateralTokens.has(supply.token) || !supply.ltv.isGreaterThan(0)) continue;
    const balance = collateral.balanceByToken.get(supply.token) ?? new BigNumber(0);
    ltvAdjustedPortfolioValue = ltvAdjustedPortfolioValue.plus(
      balance.multipliedBy(supply.oraclePx).multipliedBy(supply.ltv),
    );
  }

  return BigNumber.maximum(
    crossNotionalUsdc.dividedBy(ltvAdjustedPortfolioValue.plus(LEVERAGE_DENOMINATOR_EPSILON)),
    0,
  );
}

/** 当前 HL Standard 与弃用中的 DEX abstraction 都进入 Manual 展示变体。 */
export function buildAccountModeSummary(
  mode: AccountModeSummaryMode,
  portfolioValueUsdc: BigNumber | undefined,
  perpsInput?: PerpsAccountModeSummaryInput,
  portfolioMargin?: PortfolioMarginSummaryInput,
): ReadyAccountModeSummary {
  const perps = aggregatePerpsAccountRisk(perpsInput);
  const collateral = collateralViewOf(perpsInput);
  if (mode === "unifiedAccount") {
    const ratio = buildUnifiedAccountRatio(collateral);
    return {
      kind: "unified",
      portfolioValueUsdc,
      unifiedAccountRatio: ratio,
      unifiedAccountRiskLevel: accountRatioRiskLevel(ratio),
      unrealizedPnlUsdc: perps?.unrealizedPnlUsdc,
      perpsMaintenanceMarginUsdc: perps?.maintenanceMarginUsdc,
      unifiedAccountLeverage: buildUnifiedAccountLeverage(collateral, perps?.crossNotionalUsdc),
    };
  }

  if (mode === "portfolioMargin") {
    const ratio = portfolioMargin?.portfolioMarginRatio;
    const borrowCapUsed =
      portfolioMargin?.usdcToken === undefined
        ? undefined
        : portfolioMargin.portfolioBorrowRatios.get(portfolioMargin.usdcToken);
    return {
      kind: "portfolioMargin",
      portfolioMarginRatio: ratio,
      portfolioMarginRiskLevel: accountRatioRiskLevel(ratio),
      portfolioValueUsdc,
      unrealizedPnlUsdc: perps?.unrealizedPnlUsdc,
      borrowCapUsed: borrowCapUsed?.isGreaterThan(1) ? new BigNumber(1) : borrowCapUsed,
      perpsMaintenanceMarginUsdc: perps?.maintenanceMarginUsdc,
      portfolioAccountLeverage: buildPortfolioAccountLeverage(
        collateral,
        perps?.crossNotionalUsdc,
        portfolioMargin,
      ),
    };
  }

  const crossMarginRatio = divideKnownValues(
    perps?.maintenanceMarginUsdc,
    perps?.crossAccountValueUsdc,
  );
  return {
    kind: "manual",
    spotEquityUsdc: portfolioValueUsdc,
    perpsEquityUsdc: perps?.accountValueUsdc,
    perpsBalanceUsdc:
      perps?.accountValueUsdc !== undefined && perps.unrealizedPnlUsdc !== undefined
        ? perps.accountValueUsdc.minus(perps.unrealizedPnlUsdc)
        : undefined,
    unrealizedPnlUsdc: perps?.unrealizedPnlUsdc,
    crossMarginRatio,
    crossMarginRiskLevel: accountRatioRiskLevel(crossMarginRatio),
    maintenanceMarginUsdc: perps?.maintenanceMarginUsdc,
    crossAccountLeverage: divideKnownValues(perps?.crossNotionalUsdc, perps?.crossAccountValueUsdc),
  };
}
