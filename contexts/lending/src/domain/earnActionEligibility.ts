import type BigNumber from "bignumber.js";

import type { AccountAbstractionMode } from "@sigla/account";

import type { LendingAccountState, LendingReserve } from "./LendingModels";

/**
 * Earn Action Eligibility：四动作（Supply / Withdraw / Borrow / Repay）的可用性与原因。
 * 判定逐条镜像官方 `BorrowLendPage` bundle（ADR-0165 §2），渲染器只把 reason 映射成文案。
 *
 * 「未就绪」= 账户模式或 Lending 账户状态 unknown（官方对应 trader state 未就绪），一律 fail closed。
 */
export type EarnActionBlockReason =
  /** 账户模式 / Lending 账户状态 unknown。官方无 tooltip。 */
  | "notReady"
  /** "When portfolio margin is enabled, users automatically earn interest on assets not used for trading. Manual supplying and withdrawing is disabled." */
  | "portfolioMarginManualLending"
  /** "Borrowing is automated in Portfolio Margin mode." */
  | "portfolioMarginAutomatedBorrow"
  /** 页头 Withdraw："You have no supplied assets to withdraw." */
  | "noSuppliedAssets"
  /** 当前网络未开放手动借款（`NetworkConfig.isManualBorrowEnabled()`，mainnet 待 testnet 实签 QA）。Sigla 自有门，官方无。 */
  | "manualBorrowDisabled"
  /** "Supply a supported collateral asset to borrow." */
  | "noCollateralSupply"
  /** "You have no borrows to repay." */
  | "noBorrows"
  /** 无可供给的 reserve（页头 Supply）。官方无 tooltip。 */
  | "noSuppliableReserve"
  /** 该 reserve 官方不开放手动供给（USDH）。官方无 tooltip。 */
  | "unsuppliableReserve"
  /** 该 token Spot available ≤ 0 或读不到。官方无 tooltip。 */
  | "noSpotAvailable"
  /** 该 token 无供给可取。官方无 tooltip。 */
  | "nothingSupplied";

export type EarnActionAvailability =
  { readonly enabled: true } | { readonly enabled: false; readonly reason: EarnActionBlockReason };

/**
 * 有面向用户说明的禁用原因（官方 `BorrowLendPage` tooltip 有文案的那几条 + Sigla 网络闸）。
 * 其余原因（未就绪 / 余额为零 / USDH 等）官方只置灰不解释。原因码 → 文案留在各壳 i18n。
 */
const EARN_ACTION_DISABLED_REASONS = [
  "portfolioMarginManualLending",
  "portfolioMarginAutomatedBorrow",
  "noSuppliedAssets",
  "manualBorrowDisabled",
  "noCollateralSupply",
  "noBorrows",
] as const satisfies ReadonlyArray<EarnActionBlockReason>;

export type EarnActionDisabledReason = (typeof EARN_ACTION_DISABLED_REASONS)[number];

function isDisabledReason(reason: EarnActionBlockReason): reason is EarnActionDisabledReason {
  return (EARN_ACTION_DISABLED_REASONS as ReadonlyArray<EarnActionBlockReason>).includes(reason);
}

/** 可用性 → 需向用户说明的禁用原因码；可用或官方不解释 ⇒ undefined。 */
export function earnActionDisabledReason(
  availability: EarnActionAvailability,
): EarnActionDisabledReason | undefined {
  if (availability.enabled || !isDisabledReason(availability.reason)) return undefined;
  return availability.reason;
}

/**
 * Repay 两条路由：非 Portfolio Margin 走 `borrowLend` repay；Portfolio Margin 是官方「卖出另一现货资产还款」
 * 的市价单流程（不走 `borrowLend`，SIGLA-1003）。
 */
export type EarnRepayRoute = "borrowLend" | "portfolioMarginSell";

export type EarnRepayAvailability =
  | { readonly enabled: true; readonly route: EarnRepayRoute }
  | { readonly enabled: false; readonly reason: EarnActionBlockReason };

/** 判定所需事实。`accountMode` / `account` 为 undefined 即「未就绪」。 */
export interface EarnEligibilityFacts {
  readonly accountMode: AccountAbstractionMode | undefined;
  readonly account: LendingAccountState | undefined;
  /** 协议返回顺序；页头默认 token 按此顺序取第一个（与官方一致）。 */
  readonly reserves: ReadonlyArray<LendingReserve>;
  /** 官方不开放手动供给的 reserve（USDH），由 projection 依 token metadata 判定。 */
  readonly unsuppliableTokens: ReadonlySet<number>;
  /** 网络级借款闸（ADR-0165 §5）：壳注入 `NetworkConfig.isManualBorrowEnabled()`。 */
  readonly manualBorrowEnabled: boolean;
}

export interface EarnHeaderActions {
  readonly supply: EarnActionAvailability;
  /** 可用时带默认 token（第一个有供给的 reserve）。 */
  readonly withdraw: EarnActionAvailability & { readonly token?: number };
  readonly borrow: EarnActionAvailability;
  /** 可用时带默认 token（第一个有借款的 reserve）。 */
  readonly repay: EarnRepayAvailability & { readonly token?: number };
}

const ENABLED: EarnActionAvailability = { enabled: true };

function blocked(reason: EarnActionBlockReason): { enabled: false; reason: EarnActionBlockReason } {
  return { enabled: false, reason };
}

/** 官方 `H = PM || !ready`：Supply / Withdraw 的共同前置。PM 原因优先于未就绪（官方 tooltip 同序）。 */
function manualLendingGate(facts: EarnEligibilityFacts): EarnActionAvailability {
  if (facts.accountMode === undefined) return blocked("notReady");
  if (facts.accountMode === "portfolioMargin") return blocked("portfolioMarginManualLending");
  if (facts.account === undefined) return blocked("notReady");
  return ENABLED;
}

/**
 * 官方 `Se = PM || !hasCollateralSupply || !ready`，外加 Sigla 网络闸。
 * PM 原因优先于网络闸：PM 下借款本就自动完成，比「本网络未开放」更准确。
 */
function borrowGate(facts: EarnEligibilityFacts): EarnActionAvailability {
  if (facts.accountMode === undefined) return blocked("notReady");
  if (facts.accountMode === "portfolioMargin") return blocked("portfolioMarginAutomatedBorrow");
  if (!facts.manualBorrowEnabled) return blocked("manualBorrowDisabled");
  const account = facts.account;
  if (account === undefined) return blocked("notReady");
  const hasCollateralSupply = facts.reserves.some(
    (reserve) => reserve.role === "collateral" && account.positionFor(reserve.token).hasSupply(),
  );
  return hasCollateralSupply ? ENABLED : blocked("noCollateralSupply");
}

/**
 * 单 token Repay（Borrow Table 行内 / Trade 页 spot 行）：官方 `value ≤ 0 || !ready`；
 * Portfolio Margin 不禁用，只把路由切到卖币还款。
 */
export function resolveRepayAvailability(input: {
  readonly accountMode: AccountAbstractionMode | undefined;
  readonly account: LendingAccountState | undefined;
  readonly token: number;
}): EarnRepayAvailability {
  if (input.account === undefined) return blocked("notReady");
  if (!input.account.positionFor(input.token).hasBorrow()) {
    return blocked("noBorrows");
  }
  if (input.accountMode === undefined) return blocked("notReady");
  return {
    enabled: true,
    route: input.accountMode === "portfolioMargin" ? "portfolioMarginSell" : "borrowLend",
  };
}

export function resolveEarnHeaderActions(facts: EarnEligibilityFacts): EarnHeaderActions {
  const lendingGate = manualLendingGate(facts);
  const account = facts.account;

  const supply: EarnActionAvailability = !lendingGate.enabled
    ? lendingGate
    : facts.reserves.some((reserve) => !facts.unsuppliableTokens.has(reserve.token))
      ? ENABLED
      : blocked("noSuppliableReserve");

  const suppliedToken = facts.reserves.find((reserve) =>
    account?.positionFor(reserve.token).hasSupply(),
  )?.token;
  const withdraw: EarnHeaderActions["withdraw"] = !lendingGate.enabled
    ? lendingGate
    : suppliedToken === undefined
      ? blocked("noSuppliedAssets")
      : { enabled: true, token: suppliedToken };

  const borrowedToken = facts.reserves.find((reserve) =>
    account?.positionFor(reserve.token).hasBorrow(),
  )?.token;
  const repay: EarnHeaderActions["repay"] =
    borrowedToken === undefined
      ? blocked(account === undefined ? "notReady" : "noBorrows")
      : {
          ...resolveRepayAvailability({
            accountMode: facts.accountMode,
            account,
            token: borrowedToken,
          }),
          token: borrowedToken,
        };

  return { supply, withdraw, borrow: borrowGate(facts), repay };
}

/** Supply Table 行内 Supply / Withdraw。 */
export function resolveSupplyRowActions(
  facts: EarnEligibilityFacts,
  row: { readonly token: number; readonly spotAvailable: BigNumber | undefined },
): { readonly supply: EarnActionAvailability; readonly withdraw: EarnActionAvailability } {
  const lendingGate = manualLendingGate(facts);
  if (!lendingGate.enabled) return { supply: lendingGate, withdraw: lendingGate };
  const supply: EarnActionAvailability = facts.unsuppliableTokens.has(row.token)
    ? blocked("unsuppliableReserve")
    : row.spotAvailable?.isGreaterThan(0)
      ? ENABLED
      : blocked("noSpotAvailable");
  const withdraw: EarnActionAvailability = facts.account?.positionFor(row.token).hasSupply()
    ? ENABLED
    : blocked("nothingSupplied");
  return { supply, withdraw };
}

/** Borrow Table 行内 Borrow / Repay。官方行内 Borrow 与页头同一判定（有抵押即全部 Quote Reserve 可借）。 */
export function resolveBorrowRowActions(
  facts: EarnEligibilityFacts,
  token: number,
): { readonly borrow: EarnActionAvailability; readonly repay: EarnRepayAvailability } {
  return {
    borrow: borrowGate(facts),
    repay: resolveRepayAvailability({
      accountMode: facts.accountMode,
      account: facts.account,
      token,
    }),
  };
}
