import type { AccountAbstractionMode } from "@sigla/account";

import type {
  BorrowDialogOption,
  BorrowTableRow,
  EarnTables,
  RepayDialogOption,
  SupplyDialogOption,
  WithdrawDialogOption,
} from "./earnTables";

/**
 * Earn 动作会话种类。`repay` = borrowLend 还款；`portfolioMarginRepay` = PM 卖币还款
 * （现货市价单，不走 borrowLend，SIGLA-1003）。
 */
export type EarnActionKind = "supply" | "withdraw" | "borrow" | "repay" | "portfolioMarginRepay";

/** 各动作可选 token（协议顺序）；表格未就绪 ⇒ 全空。 */
export interface EarnActionCandidates {
  readonly supply: ReadonlyArray<SupplyDialogOption>;
  readonly withdraw: ReadonlyArray<WithdrawDialogOption>;
  readonly borrow: ReadonlyArray<BorrowDialogOption>;
  readonly repay: ReadonlyArray<RepayDialogOption>;
  /** PM 下有借款的 Borrow Table 行；非 PM 恒空。 */
  readonly portfolioMarginRepay: ReadonlyArray<BorrowTableRow>;
}

/** 当前打开的动作会话：绑定发起时的地址，换地址即失效。 */
export interface EarnActionSelection {
  readonly kind: EarnActionKind;
  readonly token: number;
  readonly address: string | undefined;
}

/** 官方页头 Supply 默认 USDC（协议序首个可供给 token 即 USDC）；USDC 不在显示名映射表内，显示名即 L1 名。 */
const DEFAULT_SUPPLY_ASSET = "USDC";

export function projectEarnActionCandidates(
  tables: EarnTables | undefined,
  accountMode: AccountAbstractionMode | undefined,
): EarnActionCandidates {
  return {
    supply: (tables?.dialogs.supply ?? []).flatMap((group) => group.options),
    withdraw: tables?.dialogs.withdraw ?? [],
    borrow: tables?.dialogs.borrow ?? [],
    repay: tables?.dialogs.repay ?? [],
    portfolioMarginRepay:
      accountMode === "portfolioMargin"
        ? (tables?.borrow.rows ?? []).filter((row) => row.yourBorrowed?.isGreaterThan(0) === true)
        : [],
  };
}

/** Repay 两条路由按账户模式分派：PM 卖币还款 / 其余 borrowLend。 */
export function earnRepayActionKind(
  accountMode: AccountAbstractionMode | undefined,
): "repay" | "portfolioMarginRepay" {
  return accountMode === "portfolioMargin" ? "portfolioMarginRepay" : "repay";
}

/**
 * 页头默认 token：Supply 取 USDC（缺省回落首个可供给 token），Borrow 取协议序首个 Quote Reserve（同官方）。
 * 无候选 ⇒ undefined（页头按钮置灰）。
 */
export function resolveEarnDefaultTokens(candidates: EarnActionCandidates): {
  readonly supply: number | undefined;
  readonly borrow: number | undefined;
} {
  const supply =
    candidates.supply.find((option) => option.asset === DEFAULT_SUPPLY_ASSET) ??
    candidates.supply[0];
  return { supply: supply?.token, borrow: candidates.borrow[0]?.token };
}

/**
 * 会话有效性：发起地址 ≠ 当前地址（换号 / 登出）或所选 token 已不在该动作候选里 ⇒ 失效（undefined），
 * 壳据此关掉陈旧的弹窗 / sheet，不在别的账户数据上执行动作。
 */
export function resolveEarnActionSession(
  selection: EarnActionSelection | undefined,
  current: { readonly address: string | undefined; readonly candidates: EarnActionCandidates },
): EarnActionSelection | undefined {
  if (selection === undefined || selection.address !== current.address) return undefined;
  return current.candidates[selection.kind].some((option) => option.token === selection.token)
    ? selection
    : undefined;
}
