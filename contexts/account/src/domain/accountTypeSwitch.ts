// Account Type 切换前置条件（SIGLA-1016）。判定口径全部来自 SIGLA-1015 testnet 实测
// （`.scratch/account-type-switch-guard/FINDINGS.md`）——官方文档
// https://hyperliquid.gitbook.io/hyperliquid-docs/trading/portfolio-margin 没有列出任何前置条件，
// L1 拒单是最终裁判；本模块只在被拒后把原文归类、并说出这次切换需满足的条件。
import {
  accountTypeFromAbstraction,
  type AccountAbstractionMode,
  type AccountType,
} from "./accountAbstraction";

/**
 * 切换前置条件的两组（CONTEXT.md「切换前置条件」）：
 * - `flatAccount`：无持仓 / 无挂单 / 无进行中 TWAP
 * - `noLending`：无借款 / 无 Earn 供给（PM 下闲置余额的自动生息不算）
 */
export type AccountTypeSwitchRequirement = "flatAccount" | "noLending";

/**
 * 某次切换（起点 → 目标）L1 要求先满足的条件，按 FINDINGS 阻断矩阵：
 * - 离开 Unified、离开 PM、进入 PM：`flatAccount`
 * - 进入 PM：再加 `noLending`
 * - Manual → Unified：无条件
 * - legacy `default` / `dexAbstraction` 起点未实测：按最严格口径，去任何目标都要 `flatAccount`
 *
 * 不做客户端预拦截：只用于 L1 拒单后告诉用户这次切换需满足的全部条件。
 */
export function accountTypeSwitchRequirements(
  from: AccountAbstractionMode,
  to: AccountType,
): ReadonlyArray<AccountTypeSwitchRequirement> {
  if (accountTypeFromAbstraction(from) === to) return [];
  const isLegacy = from === "default" || from === "dexAbstraction";
  const needsFlatAccount =
    isLegacy || from === "unifiedAccount" || from === "portfolioMargin" || to === "portfolioMargin";
  return [
    ...(needsFlatAccount ? (["flatAccount"] as const) : []),
    ...(to === "portfolioMargin" ? (["noLending"] as const) : []),
  ];
}

// —— L1 拒单分类 ——

export type AccountTypeSwitchRejectKind = "accountTypeSwitchBlocked" | "portfolioMarginIneligible";

/**
 * FINDINGS「拒单原文」三条。A / B 不含具体是哪一项（A 甚至不提 earn / borrow 却优先于 B 报出），
 * 所以只能归类为「先清理再切换」，提示文案按本次起点 → 目标列出全部条件（`accountTypeSwitchRequirements`）。
 */
const REJECT_PATTERNS: ReadonlyArray<readonly [string, AccountTypeSwitchRejectKind]> = [
  ["cannot disable unified account", "accountTypeSwitchBlocked"],
  ["cannot modify portfolio margin", "accountTypeSwitchBlocked"],
  ["portfolio margin requires account value", "portfolioMarginIneligible"],
];

export function classifyAccountTypeSwitchReject(
  message: string,
): AccountTypeSwitchRejectKind | undefined {
  const normalized = message.toLowerCase();
  return REJECT_PATTERNS.find(([pattern]) => normalized.includes(pattern))?.[1];
}

/** HL 切换拒单的结构化形态：壳按 `kind` 出本地化文案，不再透传 HL 原文。 */
export class AccountTypeSwitchRejectedError extends Error {
  readonly kind: AccountTypeSwitchRejectKind;

  constructor(kind: AccountTypeSwitchRejectKind, options?: { cause?: unknown }) {
    super(`Account type switch rejected: ${kind}`, options);
    this.name = "AccountTypeSwitchRejectedError";
    this.kind = kind;
  }
}
