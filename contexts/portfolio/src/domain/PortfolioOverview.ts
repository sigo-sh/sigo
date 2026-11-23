import BigNumber from "bignumber.js";

import type { AccountAbstractionMode } from "@sigla/account";
import { isUnifiedBalanceMode } from "@sigla/account/server";

import {
  stakingAccountHype,
  stakingEquityUsdc,
  type StakingHoldings,
} from "./calculators/StakingEquityCalculator";

export type PortfolioEquityComponent = "trading" | "vaults" | "earn" | "staking";

export interface PortfolioEquitySlice {
  readonly component: PortfolioEquityComponent;
  readonly equityUsdc: string;
}

export interface SpotBalanceValuationInput {
  readonly coin: string;
  readonly total: string;
  /** USDC 计价 markPx；非零余额缺失时，Trading Equity 必须保持 unknown。 */
  readonly markPx: string | null;
}

export interface VaultEquityInput {
  readonly equityUsd: string;
}

export interface PortfolioOverviewInput {
  readonly accountMode: AccountAbstractionMode | undefined;
  /** Manual/Standard 独立 Perps `marginSummary.accountValue`。 */
  readonly perpsAccountValueUsdc?: string;
  readonly spotBalances?: ReadonlyArray<SpotBalanceValuationInput>;
  readonly vaultEquities?: ReadonlyArray<VaultEquityInput>;
  readonly earnBalanceUsdc?: string;
  /** staking 账户三段 HYPE（delegatorSummary）；缺省 = 来源未知。 */
  readonly stakingHoldings?: StakingHoldings;
  /** HYPE/USDC mark，与 `spotBalances` 估 spot HYPE 同一帧；缺帧为 undefined。 */
  readonly hypeMarkUsdc?: string;
}

/**
 * HL Portfolio 的当前权益快照。子切片可独立已知；任一应计切片 unknown 时 Total Equity 也 unknown。
 */
export interface PortfolioOverview {
  readonly totalEquityUsdc: string | undefined;
  readonly tradingEquityUsdc: string | undefined;
  readonly vaultEquityUsdc: string | undefined;
  readonly earnBalanceUsdc: string | undefined;
  /** Staking 的 USD 估值（委托中 + 未委托 + 待提取 HYPE × HYPE mark，ADR-0170）。 */
  readonly stakingEquityUsdc: string | undefined;
  /** Staking Account 行的 HYPE 数量（同上三段之和，不依赖 HYPE 价）。 */
  readonly stakingAccountHype: string | undefined;
  readonly components: ReadonlyArray<PortfolioEquitySlice>;
}

function parseFinite(value: string): BigNumber | undefined {
  const parsed = new BigNumber(value);
  return parsed.isFinite() ? parsed : undefined;
}

function sumSpotEquity(balances: ReadonlyArray<SpotBalanceValuationInput>): BigNumber | undefined {
  let total = new BigNumber(0);
  for (const balance of balances) {
    const amount = parseFinite(balance.total);
    if (amount === undefined) return undefined;
    if (amount.isZero()) continue;

    if (balance.markPx === null) return undefined;
    const mark = parseFinite(balance.markPx);
    if (mark === undefined || !mark.isGreaterThan(0)) return undefined;
    total = total.plus(amount.multipliedBy(mark));
  }
  return total;
}

/** 导出供 `accountSummaryRead` 复用——两处求 Vault 权益合计须是同一条公式，不各写一份。 */
export function sumVaultEquity(equities: ReadonlyArray<VaultEquityInput>): BigNumber | undefined {
  let total = new BigNumber(0);
  for (const equity of equities) {
    const value = parseFinite(equity.equityUsd);
    if (value === undefined) return undefined;
    total = total.plus(value);
  }
  return total;
}

/**
 * Earn Balance 是否为 Total Equity 的应计切片。Portfolio Margin 下闲置可借资产自动 supply，
 * supplied 已含在 spot 余额里（`spotClearinghouseState` 行 `supplied = total`），再加一次 Earn 就重复；
 * 其余模式 supply 不在 spot total 里，须单独加。判据只写这一处，`buildPortfolioOverview` 与
 * `accountSummaryRead` 共用，两屏才能对同一账户逐位相等。
 *
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/trading/portfolio-margin
 */
export function earnCountsTowardTotalEquity(mode: AccountAbstractionMode | undefined): boolean {
  return mode !== "portfolioMargin";
}

function buildTradingEquity(
  input: PortfolioOverviewInput,
  spotEquity: BigNumber | undefined,
): BigNumber | undefined {
  if (input.accountMode === undefined || spotEquity === undefined) return undefined;
  if (isUnifiedBalanceMode(input.accountMode)) return spotEquity;
  if (input.perpsAccountValueUsdc === undefined) return undefined;

  const perpsEquity = parseFinite(input.perpsAccountValueUsdc);
  return perpsEquity?.plus(spotEquity);
}

/**
 * Portfolio Conformist 投影：
 * - Unified / Portfolio Margin 只估值统一 Spot/trading 余额，不加 individual Perp DEX state。
 * - Manual/Standard 才累加独立 Perps account value 与 Spot equity。
 * - Total Equity = Trading Equity + Vault Equity + Earn Balance + Staking USD 估值（ADR-0170）；
 *   Portfolio Margin 不加 Earn（见 {@link earnCountsTowardTotalEquity}），Earn 缺失也不挡总数。
 *
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/trading/account-abstraction-modes
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/trading/portfolio-margin
 */
export function buildPortfolioOverview(input: PortfolioOverviewInput): PortfolioOverview {
  const spotEquity =
    input.spotBalances === undefined ? undefined : sumSpotEquity(input.spotBalances);
  const tradingEquity = buildTradingEquity(input, spotEquity);
  const vaultEquity =
    input.vaultEquities === undefined ? undefined : sumVaultEquity(input.vaultEquities);
  const earnBalance =
    input.earnBalanceUsdc === undefined ? undefined : parseFinite(input.earnBalanceUsdc);
  const hypeMark = input.hypeMarkUsdc === undefined ? undefined : parseFinite(input.hypeMarkUsdc);
  const stakingEquity =
    input.stakingHoldings === undefined
      ? undefined
      : stakingEquityUsdc(input.stakingHoldings, hypeMark);
  const earnAccrues = earnCountsTowardTotalEquity(input.accountMode);
  const totalEquity =
    tradingEquity === undefined ||
    vaultEquity === undefined ||
    (earnAccrues && earnBalance === undefined) ||
    stakingEquity === undefined
      ? undefined
      : tradingEquity
          .plus(vaultEquity)
          .plus(earnAccrues ? (earnBalance ?? 0) : 0)
          .plus(stakingEquity);

  const components: PortfolioEquitySlice[] = [];
  if (tradingEquity !== undefined) {
    components.push({ component: "trading", equityUsdc: tradingEquity.toFixed() });
  }
  if (vaultEquity !== undefined) {
    components.push({ component: "vaults", equityUsdc: vaultEquity.toFixed() });
  }
  if (earnBalance !== undefined) {
    components.push({ component: "earn", equityUsdc: earnBalance.toFixed() });
  }
  if (stakingEquity !== undefined) {
    components.push({ component: "staking", equityUsdc: stakingEquity.toFixed() });
  }

  return {
    totalEquityUsdc: totalEquity?.toFixed(),
    tradingEquityUsdc: tradingEquity?.toFixed(),
    vaultEquityUsdc: vaultEquity?.toFixed(),
    earnBalanceUsdc: earnBalance?.toFixed(),
    stakingEquityUsdc: stakingEquity?.toFixed(),
    stakingAccountHype:
      input.stakingHoldings === undefined
        ? undefined
        : stakingAccountHype(input.stakingHoldings)?.toFixed(),
    components,
  };
}
