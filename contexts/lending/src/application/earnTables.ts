import BigNumber from "bignumber.js";

import type { AccountAbstractionMode } from "@sigla/account";

import {
  calculateAvailableToBorrow,
  calculateAvailableToWithdraw,
  calculateMaxBorrow,
} from "../domain/calculators/borrowCapacity";
import { calculateAccruedInterest } from "../domain/calculators/earnInterest";
import { calculateLendingUsdTotals } from "../domain/calculators/lendingTotals";
import {
  calculateLiquidationPrice,
  calculatePortfolioMarginLiquidationPrice,
  type LiquidationPrice,
} from "../domain/calculators/liquidationPrice";
import { calculatePositionUsdValue } from "../domain/calculators/positionUsdValue";
import { calculateMaxRepay, type RepayCapacity } from "../domain/calculators/repayCapacity";
import {
  resolveBorrowRowActions,
  resolveEarnHeaderActions,
  resolveSupplyRowActions,
  type EarnActionAvailability,
  type EarnEligibilityFacts,
  type EarnHeaderActions,
  type EarnRepayAvailability,
} from "../domain/earnActionEligibility";
import type { LendingAccountState, LendingReserve, ReserveRole } from "../domain/LendingModels";

/** 壳从 `@sigla/spot` Published Language 取得的 token metadata。 */
export interface LendingTokenMetadata {
  readonly index: number;
  /** HL L1 token 名（协议身份，按名特判 USDC / USDH 用它）。 */
  readonly name: string;
  /** Spot Token Display Name（testnet `TZERO` → `USDT`，ADR-0167）；行名 / 数量后缀 / 按名排序用它。 */
  readonly displayName: string;
  readonly szDecimals: number;
  readonly weiDecimals: number;
}

/** 壳从 `@sigla/spot` 取得的单 token Spot 余额；`availableAfterMaintenance` 只在 Portfolio Margin 有意义。 */
export interface EarnSpotBalance {
  readonly token: number;
  readonly total: BigNumber;
  readonly available: BigNumber;
  readonly availableAfterMaintenance?: BigNumber | undefined;
}

export interface LendingActionIntent {
  readonly kind: "supply" | "withdraw";
  readonly token: number;
}

export type SupplyTableColumn =
  | "asset"
  | "ltv"
  | "apy"
  | "oraclePrice"
  | "liquidationPrice"
  | "yourSupplied"
  | "yourInterestEarned"
  | "totalSupplied"
  | "action";

export type BorrowTableColumn =
  | "asset"
  | "ltv"
  | "apy"
  | "oraclePrice"
  | "yourBorrowed"
  | "yourInterestOwed"
  | "totalBorrowed"
  | "action";

export type EarnTableDirection = "asc" | "desc";

export interface EarnTableOrdering<Column extends string> {
  readonly key: Column;
  readonly direction: EarnTableDirection;
}

interface EarnTableRowBase {
  readonly token: number;
  /** reserve 在 allBorrowLendReserveStates wire 数组中的位置。 */
  readonly reserveOrder: number;
  /** token 显示名（Spot Token Display Name）；只进渲染与按名排序，身份用 `token`。 */
  readonly asset: string;
  readonly role: ReserveRole;
  readonly szDecimals: number;
  readonly weiDecimals: number;
  /** 表格数量展示精度（向下截断）：USDC 固定 2 位，其余 `szDecimals`（官方 bundle `$`）。 */
  readonly quantityDecimals: number;
  readonly ltv: BigNumber;
  readonly apy: BigNumber;
  readonly oraclePrice: BigNumber;
}

export interface SupplyTableRow extends EarnTableRowBase {
  /** `undefined` = unknown。 */
  readonly liquidationPrice: LiquidationPrice | undefined;
  readonly yourSupplied: BigNumber | undefined;
  /** `yourSupplied` × oracle 价；账户未就绪 ⇒ `undefined`。 */
  readonly yourSuppliedUsd: BigNumber | undefined;
  /** Collateral Reserve 不生息 ⇒ `notApplicable`（官方 N/A）。 */
  readonly yourInterestEarned: BigNumber | "notApplicable" | undefined;
  readonly totalSupplied: BigNumber;
  readonly availableToWithdraw: BigNumber | undefined;
  readonly actions: {
    readonly supply: EarnActionAvailability;
    readonly withdraw: EarnActionAvailability;
  };
  readonly supplyIntent: LendingActionIntent;
  readonly withdrawIntent: LendingActionIntent;
}

export interface BorrowTableRow extends EarnTableRowBase {
  readonly yourBorrowed: BigNumber | undefined;
  /** `yourBorrowed` × oracle 价；账户未就绪 ⇒ `undefined`。 */
  readonly yourBorrowedUsd: BigNumber | undefined;
  readonly yourInterestOwed: BigNumber | undefined;
  readonly totalBorrowed: BigNumber;
  readonly maxBorrow: BigNumber | undefined;
  readonly actions: {
    readonly borrow: EarnActionAvailability;
    readonly repay: EarnRepayAvailability;
  };
}

/** Supply 弹窗下拉项（官方 bundle `xe`）：带该 token 的 Spot available（`total − hold`）。 */
export interface SupplyDialogOption {
  readonly token: number;
  readonly asset: string;
  readonly role: ReserveRole;
  readonly weiDecimals: number;
  /** Spot 余额未就绪 ⇒ unknown；就绪但无该 token ⇒ 0。 */
  readonly spotAvailable: BigNumber | undefined;
}

/** Supply 弹窗按 Reserve Role 分组：Quote（"Supply to Earn"）在前、Collateral（"Supply to Borrow"）在后。 */
export interface SupplyDialogGroup {
  readonly role: ReserveRole;
  readonly options: ReadonlyArray<SupplyDialogOption>;
}

/** Withdraw 弹窗下拉项：信息行 Total Supplied / Available to Withdraw 与 MAX 的来源。 */
export interface WithdrawDialogOption {
  readonly token: number;
  readonly asset: string;
  readonly role: ReserveRole;
  readonly weiDecimals: number;
  /** 账户 unknown ⇒ unknown。 */
  readonly yourSupplied: BigNumber | undefined;
  /** 账户 unknown ⇒ unknown。 */
  readonly availableToWithdraw: BigNumber | undefined;
}

/** Borrow 弹窗下拉项：Borrow Table 的 Quote Reserve（协议顺序），MAX = Max Borrow。 */
export interface BorrowDialogOption {
  readonly token: number;
  readonly asset: string;
  readonly weiDecimals: number;
  /** 账户 unknown 或无价 ⇒ unknown。 */
  readonly maxBorrow: BigNumber | undefined;
}

/**
 * Repay 弹窗下拉项（非 Portfolio Margin；PM 下为空）：有借款的 token。Earn 页与 Trade 页 spot 行共用同一投影，
 * 保证两处 MAX / 校验口径一致。
 */
export interface RepayDialogOption {
  readonly token: number;
  readonly asset: string;
  readonly weiDecimals: number;
  /** 信息行 "Total Borrowed"；账户 unknown ⇒ unknown。 */
  readonly totalBorrowed: BigNumber | undefined;
  /** Repay Amount Model 的输入；借款或 Spot 余额 unknown ⇒ unknown。 */
  readonly capacity: RepayCapacity | undefined;
  /** MAX 展示值 `min(borrowed + 10^-wei, Spot available)`；capacity unknown ⇒ unknown。 */
  readonly maxRepay: BigNumber | undefined;
}

/** 单 token Repay 选项投影（Trade 页 spot 行直接调用；Earn Tables 逐个有借款 reserve 调用）。 */
export function projectRepayDialogOption(input: {
  readonly token: number;
  readonly asset: string;
  readonly weiDecimals: number;
  readonly borrowed: BigNumber | undefined;
  readonly spotAvailable: BigNumber | undefined;
}): RepayDialogOption {
  const capacity =
    input.borrowed === undefined || input.spotAvailable === undefined
      ? undefined
      : {
          borrowed: input.borrowed,
          spotAvailable: input.spotAvailable,
          weiDecimals: input.weiDecimals,
        };
  return {
    token: input.token,
    asset: input.asset,
    weiDecimals: input.weiDecimals,
    totalBorrowed: input.borrowed,
    capacity,
    maxRepay: capacity === undefined ? undefined : calculateMaxRepay(capacity),
  };
}

export interface EarnTables {
  readonly header: EarnHeaderActions;
  /** Available To Borrow（USD）；账户未知或数据不完整 ⇒ unknown。 */
  readonly availableToBorrow: BigNumber | undefined;
  readonly supply: {
    readonly columns: ReadonlyArray<SupplyTableColumn>;
    readonly rows: ReadonlyArray<SupplyTableRow>;
  };
  readonly borrow: {
    readonly columns: ReadonlyArray<BorrowTableColumn>;
    readonly rows: ReadonlyArray<BorrowTableRow>;
  };
  /**
   * 弹窗下拉：Supply 排除 USDH、Withdraw 列全部 reserve、Borrow 列 Borrow Table 的 Quote Reserve、
   * Repay 列有借款的 reserve，均保持协议顺序（同官方）。
   */
  readonly dialogs: {
    readonly supply: ReadonlyArray<SupplyDialogGroup>;
    readonly withdraw: ReadonlyArray<WithdrawDialogOption>;
    readonly borrow: ReadonlyArray<BorrowDialogOption>;
    readonly repay: ReadonlyArray<RepayDialogOption>;
  };
}

const SUPPLY_COLUMNS: ReadonlyArray<SupplyTableColumn> = [
  "asset",
  "ltv",
  "apy",
  "oraclePrice",
  "liquidationPrice",
  "yourSupplied",
  "yourInterestEarned",
  "totalSupplied",
  "action",
];
const BORROW_COLUMNS: ReadonlyArray<BorrowTableColumn> = [
  "asset",
  "ltv",
  "apy",
  "oraclePrice",
  "yourBorrowed",
  "yourInterestOwed",
  "totalBorrowed",
  "action",
];
/** 官方 `hideOnPortfolioMargin`：PM 下利息列隐藏。 */
const PM_SUPPLY_COLUMNS = SUPPLY_COLUMNS.filter((column) => column !== "yourInterestEarned");
const PM_BORROW_COLUMNS = BORROW_COLUMNS.filter((column) => column !== "yourInterestOwed");

/** 官方按 token 名特判的两个 reserve（bundle `f` / `A("USDH")`）。 */
const USDC_NAME = "USDC";
const USDH_NAME = "USDH";

const DEFAULT_ORDERING = { key: "asset", direction: "asc" } as const;

function validatedMetadata(
  metadataByToken: ReadonlyMap<number, LendingTokenMetadata>,
  token: number,
): LendingTokenMetadata {
  const metadata = metadataByToken.get(token);
  if (metadata === undefined) {
    throw new Error(`Missing spot token metadata for lending reserve ${token}`);
  }
  if (
    metadata.name.trim().length === 0 ||
    metadata.displayName.trim().length === 0 ||
    !Number.isSafeInteger(metadata.weiDecimals) ||
    metadata.weiDecimals < 0 ||
    !Number.isSafeInteger(metadata.szDecimals) ||
    metadata.szDecimals < 0
  ) {
    throw new Error(`Invalid spot token metadata for lending reserve ${token}`);
  }
  return metadata;
}

/**
 * Earn Tables 投影（ADR-0165 §2）：Supply Table 列全部 reserve、Borrow Table 列 Quote Reserve，
 * USDH 只在该表持仓 > 0 时显示；资格不靠隐藏行，而由每行 Earn Action Eligibility 表达。
 * 默认 Asset 升序。缺 token metadata 抛错（可诊断的数据不完整，不显示裸 index）。
 */
export function projectEarnTables(input: {
  readonly reserves: ReadonlyArray<LendingReserve>;
  readonly tokens: ReadonlyArray<LendingTokenMetadata>;
  readonly account: LendingAccountState | undefined;
  readonly accountMode: AccountAbstractionMode | undefined;
  /** Spot 余额未就绪 ⇒ undefined（行内 Supply fail closed）。 */
  readonly spotBalances: ReadonlyArray<EarnSpotBalance> | undefined;
  /** 网络级借款闸：壳注入 `NetworkConfig.isManualBorrowEnabled()`（ADR-0165 §5）。 */
  readonly manualBorrowEnabled: boolean;
}): EarnTables {
  const { reserves, account, accountMode } = input;
  const metadataByToken = new Map(input.tokens.map((token) => [token.index, token]));
  const metadata = new Map(
    reserves.map((reserve) => [reserve.token, validatedMetadata(metadataByToken, reserve.token)]),
  );
  // reserves 全集已在上一步校验；按 reserve 取必然命中。
  const metadataOf = (token: number): LendingTokenMetadata => {
    const found = metadata.get(token);
    if (found === undefined)
      throw new Error(`Missing spot token metadata for lending reserve ${token}`);
    return found;
  };
  const assetOf = (token: number): string => metadataOf(token).displayName;
  const spotByToken = new Map(input.spotBalances?.map((balance) => [balance.token, balance]));
  const unsuppliableTokens = new Set(
    reserves
      .filter((reserve) => metadata.get(reserve.token)?.name === USDH_NAME)
      .map((reserve) => reserve.token),
  );
  const facts: EarnEligibilityFacts = {
    accountMode,
    account,
    reserves,
    unsuppliableTokens,
    manualBorrowEnabled: input.manualBorrowEnabled,
  };
  const totals = account === undefined ? undefined : calculateLendingUsdTotals(account, reserves);
  const availableToBorrow = totals === undefined ? undefined : calculateAvailableToBorrow(totals);
  const portfolioMargin = accountMode === "portfolioMargin";

  const rowBase = (
    reserve: LendingReserve,
    reserveOrder: number,
    apy: BigNumber,
  ): EarnTableRowBase => {
    const token = metadataOf(reserve.token);
    return {
      token: reserve.token,
      reserveOrder,
      asset: token.displayName,
      role: reserve.role,
      szDecimals: token.szDecimals,
      weiDecimals: token.weiDecimals,
      quantityDecimals: token.name === USDC_NAME ? 2 : token.szDecimals,
      ltv: reserve.ltv,
      apy,
      oraclePrice: reserve.oraclePrice,
    };
  };

  const liquidationPriceOf = (reserve: LendingReserve): LiquidationPrice | undefined => {
    if (!portfolioMargin)
      return calculateLiquidationPrice({ token: reserve.token, account, reserves });
    const spot = spotByToken.get(reserve.token);
    return calculatePortfolioMarginLiquidationPrice({
      reserve,
      spotTotal: spot?.total ?? new BigNumber(0),
      availableAfterMaintenance: spot?.availableAfterMaintenance,
    });
  };

  const spotAvailableOf = (token: number): BigNumber | undefined =>
    spotByToken.get(token)?.available ??
    (input.spotBalances === undefined ? undefined : new BigNumber(0));

  const availableToWithdrawOf = (reserve: LendingReserve): BigNumber | undefined => {
    const position = account?.positionFor(reserve.token);
    return position === undefined || availableToBorrow === undefined
      ? undefined
      : calculateAvailableToWithdraw({ position, reserve, availableToBorrow });
  };

  const reservesWithOrder = reserves.map((reserve, reserveOrder) => ({ reserve, reserveOrder }));
  const supplyRows = reservesWithOrder
    .filter(
      ({ reserve }) =>
        !unsuppliableTokens.has(reserve.token) ||
        account?.positionFor(reserve.token).hasSupply() === true,
    )
    .map(({ reserve, reserveOrder }): SupplyTableRow => {
      const position = account?.positionFor(reserve.token);
      return {
        ...rowBase(reserve, reserveOrder, reserve.supplyYearlyRate),
        liquidationPrice: liquidationPriceOf(reserve),
        yourSupplied: position?.supplyValue,
        yourSuppliedUsd: position && calculatePositionUsdValue(position, reserve).supplied,
        yourInterestEarned:
          reserve.role === "collateral"
            ? "notApplicable"
            : position &&
              calculateAccruedInterest({
                value: position.supplyValue,
                basis: position.supplyBasis,
              }),
        totalSupplied: reserve.totalSupplied,
        availableToWithdraw: availableToWithdrawOf(reserve),
        actions: resolveSupplyRowActions(facts, {
          token: reserve.token,
          spotAvailable: spotAvailableOf(reserve.token),
        }),
        supplyIntent: { kind: "supply", token: reserve.token },
        withdrawIntent: { kind: "withdraw", token: reserve.token },
      };
    });

  const borrowReserves = reservesWithOrder
    .filter(({ reserve }) => reserve.role === "quote")
    .filter(
      ({ reserve }) =>
        !unsuppliableTokens.has(reserve.token) ||
        account?.positionFor(reserve.token).hasBorrow() === true,
    );
  const maxBorrowOf = (reserve: LendingReserve): BigNumber | undefined =>
    availableToBorrow === undefined ? undefined : calculateMaxBorrow(availableToBorrow, reserve);
  const borrowRows = borrowReserves.map(({ reserve, reserveOrder }): BorrowTableRow => {
    const position = account?.positionFor(reserve.token);
    return {
      ...rowBase(reserve, reserveOrder, reserve.borrowYearlyRate),
      yourBorrowed: position?.borrowValue,
      yourBorrowedUsd: position && calculatePositionUsdValue(position, reserve).borrowed,
      yourInterestOwed:
        position &&
        calculateAccruedInterest({ value: position.borrowValue, basis: position.borrowBasis }),
      totalBorrowed: reserve.totalBorrowed,
      maxBorrow: maxBorrowOf(reserve),
      actions: resolveBorrowRowActions(facts, reserve.token),
    };
  });

  const supplyOptions = reserves
    .filter((reserve) => !unsuppliableTokens.has(reserve.token))
    .map((reserve): SupplyDialogOption => ({
      token: reserve.token,
      asset: assetOf(reserve.token),
      role: reserve.role,
      weiDecimals: metadataOf(reserve.token).weiDecimals,
      spotAvailable: spotAvailableOf(reserve.token),
    }));
  const supplyGroups = (["quote", "collateral"] as const)
    .map((role) => ({ role, options: supplyOptions.filter((option) => option.role === role) }))
    .filter((group) => group.options.length > 0);
  const withdrawOptions = reserves.map((reserve): WithdrawDialogOption => ({
    token: reserve.token,
    asset: assetOf(reserve.token),
    role: reserve.role,
    weiDecimals: metadataOf(reserve.token).weiDecimals,
    yourSupplied: account?.positionFor(reserve.token).supplyValue,
    availableToWithdraw: availableToWithdrawOf(reserve),
  }));
  const borrowOptions = borrowReserves.map(({ reserve }): BorrowDialogOption => ({
    token: reserve.token,
    asset: assetOf(reserve.token),
    weiDecimals: metadataOf(reserve.token).weiDecimals,
    maxBorrow: maxBorrowOf(reserve),
  }));
  // Portfolio Margin 的 Repay 是卖币还款（SIGLA-1003），不进 borrowLend Repay 弹窗。
  const repayOptions = reserves
    .filter(
      (reserve) => !portfolioMargin && account?.positionFor(reserve.token).hasBorrow() === true,
    )
    .map((reserve) =>
      projectRepayDialogOption({
        token: reserve.token,
        asset: assetOf(reserve.token),
        weiDecimals: metadataOf(reserve.token).weiDecimals,
        borrowed: account?.positionFor(reserve.token).borrowValue,
        spotAvailable: spotAvailableOf(reserve.token),
      }),
    );

  return {
    header: resolveEarnHeaderActions(facts),
    availableToBorrow,
    supply: {
      columns: portfolioMargin ? PM_SUPPLY_COLUMNS : SUPPLY_COLUMNS,
      rows: sortSupplyRows(supplyRows, DEFAULT_ORDERING),
    },
    borrow: {
      columns: portfolioMargin ? PM_BORROW_COLUMNS : BORROW_COLUMNS,
      rows: sortBorrowRows(borrowRows, DEFAULT_ORDERING),
    },
    dialogs: {
      supply: supplyGroups,
      withdraw: withdrawOptions,
      borrow: borrowOptions,
      repay: repayOptions,
    },
  };
}

type Comparable = string | BigNumber | undefined;

const ZERO = new BigNumber(0);

function supplyComparable(row: SupplyTableRow, key: SupplyTableColumn): Comparable {
  switch (key) {
    case "asset":
    case "action":
      return row.asset;
    case "ltv":
      return row.ltv;
    case "apy":
      return row.apy;
    case "oraclePrice":
      return row.oraclePrice;
    // 官方把 none 当 0 参与排序；unknown 排末尾。
    case "liquidationPrice":
      return row.liquidationPrice === undefined
        ? undefined
        : row.liquidationPrice.kind === "price"
          ? row.liquidationPrice.value
          : ZERO;
    case "yourSupplied":
      return row.yourSupplied;
    // 官方 N/A 行按 0 排序。
    case "yourInterestEarned":
      return row.yourInterestEarned === "notApplicable" ? ZERO : row.yourInterestEarned;
    case "totalSupplied":
      return row.totalSupplied;
  }
}

function borrowComparable(row: BorrowTableRow, key: BorrowTableColumn): Comparable {
  switch (key) {
    case "asset":
    case "action":
      return row.asset;
    case "ltv":
      return row.ltv;
    case "apy":
      return row.apy;
    case "oraclePrice":
      return row.oraclePrice;
    case "yourBorrowed":
      return row.yourBorrowed;
    case "yourInterestOwed":
      return row.yourInterestOwed;
    case "totalBorrowed":
      return row.totalBorrowed;
  }
}

function compareDefined(left: string | BigNumber, right: string | BigNumber): number {
  // ticker 按码点比较，不随运行时 locale 漂移。
  if (typeof left === "string" || typeof right === "string") {
    const [a, b] = [String(left), String(right)];
    return a === b ? 0 : a < b ? -1 : 1;
  }
  return left.comparedTo(right) ?? 0;
}

/** 稳定排序：BigNumber 比较，unknown 无论方向恒在末尾。 */
function sortRows<Row extends EarnTableRowBase, Column extends string>(
  rows: ReadonlyArray<Row>,
  ordering: EarnTableOrdering<Column>,
  comparable: (row: Row, key: Column) => Comparable,
): ReadonlyArray<Row> {
  const sign = ordering.direction === "asc" ? 1 : -1;
  return rows
    .map((row) => ({ row, value: comparable(row, ordering.key) }))
    .sort((left, right) => {
      if (left.value === undefined || right.value === undefined) {
        if (left.value === right.value) return left.row.reserveOrder - right.row.reserveOrder;
        return left.value === undefined ? 1 : -1;
      }
      const compared = compareDefined(left.value, right.value);
      return compared === 0 ? left.row.reserveOrder - right.row.reserveOrder : compared * sign;
    })
    .map(({ row }) => row);
}

export function sortSupplyRows(
  rows: ReadonlyArray<SupplyTableRow>,
  ordering: EarnTableOrdering<SupplyTableColumn>,
): ReadonlyArray<SupplyTableRow> {
  return sortRows(rows, ordering, supplyComparable);
}

export function sortBorrowRows(
  rows: ReadonlyArray<BorrowTableRow>,
  ordering: EarnTableOrdering<BorrowTableColumn>,
): ReadonlyArray<BorrowTableRow> {
  return sortRows(rows, ordering, borrowComparable);
}
