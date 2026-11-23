import type BigNumber from "bignumber.js";

import {
  earnActionDisabledReason,
  type EarnActionDisabledReason,
} from "../domain/earnActionEligibility";
import { formatEarnQuantity, formatEarnTokenAmount } from "../domain/earnQuantityFormat";
import {
  sortBorrowRows,
  sortSupplyRows,
  type BorrowTableColumn,
  type BorrowTableRow,
  type EarnTableOrdering,
  type SupplyTableColumn,
  type SupplyTableRow,
} from "./earnTables";

/** Supply 表展示行：投影行 + 已格式化的数量串 + 行内动作需说明的禁用原因。 */
export interface EarnSupplyDisplayRow extends SupplyTableRow {
  readonly quantityText: {
    /** `<截断数量> <ticker>`；unknown ⇒ `--`。 */
    readonly yourSupplied: string;
    /** Collateral Reserve 不生息（`notApplicable`）⇒ undefined，壳出 N/A。 */
    readonly yourInterestEarned: string | undefined;
    readonly totalSupplied: string;
    /** 只有截断数量（不带 ticker）；unknown ⇒ undefined。 */
    readonly yourSuppliedAmount: string | undefined;
  };
  readonly disabledReason: {
    readonly supply: EarnActionDisabledReason | undefined;
    readonly withdraw: EarnActionDisabledReason | undefined;
  };
}

/** Borrow 表展示行：投影行 + 已格式化的数量串 + 行内动作需说明的禁用原因。 */
export interface EarnBorrowDisplayRow extends BorrowTableRow {
  readonly quantityText: {
    readonly yourBorrowed: string;
    readonly yourInterestOwed: string;
    readonly totalBorrowed: string;
    readonly yourBorrowedAmount: string | undefined;
  };
  readonly disabledReason: {
    readonly borrow: EarnActionDisabledReason | undefined;
    readonly repay: EarnActionDisabledReason | undefined;
  };
}

function amountOf(value: BigNumber | undefined, decimals: number): string | undefined {
  return value === undefined ? undefined : formatEarnTokenAmount(value, decimals);
}

function supplyDisplayRow(row: SupplyTableRow): EarnSupplyDisplayRow {
  const interest = row.yourInterestEarned;
  return {
    ...row,
    quantityText: {
      yourSupplied: formatEarnQuantity(row.yourSupplied, row),
      yourInterestEarned:
        interest === "notApplicable" ? undefined : formatEarnQuantity(interest, row),
      totalSupplied: formatEarnQuantity(row.totalSupplied, row),
      yourSuppliedAmount: amountOf(row.yourSupplied, row.quantityDecimals),
    },
    disabledReason: {
      supply: earnActionDisabledReason(row.actions.supply),
      withdraw: earnActionDisabledReason(row.actions.withdraw),
    },
  };
}

function borrowDisplayRow(row: BorrowTableRow): EarnBorrowDisplayRow {
  return {
    ...row,
    quantityText: {
      yourBorrowed: formatEarnQuantity(row.yourBorrowed, row),
      yourInterestOwed: formatEarnQuantity(row.yourInterestOwed, row),
      totalBorrowed: formatEarnQuantity(row.totalBorrowed, row),
      yourBorrowedAmount: amountOf(row.yourBorrowed, row.quantityDecimals),
    },
    disabledReason: {
      borrow: earnActionDisabledReason(row.actions.borrow),
      repay: earnActionDisabledReason(row.actions.repay),
    },
  };
}

/**
 * Supply 表展示行（两壳共用）：按 `ordering` 排序（省略 = 保持投影顺序），逐行附数量串（向下截断，
 * Earn 表格口径）与禁用原因。壳只做打码与渲染。
 */
export function earnSupplyDisplayRows(
  rows: ReadonlyArray<SupplyTableRow>,
  ordering?: EarnTableOrdering<SupplyTableColumn>,
): ReadonlyArray<EarnSupplyDisplayRow> {
  const ordered = ordering === undefined ? rows : sortSupplyRows(rows, ordering);
  return ordered.map(supplyDisplayRow);
}

/** Borrow 表展示行（两壳共用），同 {@link earnSupplyDisplayRows}。 */
export function earnBorrowDisplayRows(
  rows: ReadonlyArray<BorrowTableRow>,
  ordering?: EarnTableOrdering<BorrowTableColumn>,
): ReadonlyArray<EarnBorrowDisplayRow> {
  const ordered = ordering === undefined ? rows : sortBorrowRows(rows, ordering);
  return ordered.map(borrowDisplayRow);
}
