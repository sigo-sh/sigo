import type { Address } from "@sigla/shared-kernel";

/** HL 账户抽象原始读态。legacy `default` / `dexAbstraction` 只读兼容，不作为新写目标。 */
export type AccountAbstractionMode =
  "unifiedAccount" | "portfolioMargin" | "disabled" | "default" | "dexAbstraction";

/** 产品只暴露 HL 当前支持的三种 Account Type。 */
export type AccountType = "unified" | "portfolioMargin" | "manual";

/** `userSetAbstraction` 接受的产品写目标。 */
export type UserAbstractionTarget = "unifiedAccount" | "portfolioMargin" | "disabled";

export function accountTypeFromAbstraction(mode: AccountAbstractionMode): AccountType {
  if (mode === "unifiedAccount") return "unified";
  if (mode === "portfolioMargin") return "portfolioMargin";
  return "manual";
}

export function userAbstractionTargetFor(type: AccountType): UserAbstractionTarget {
  if (type === "unified") return "unifiedAccount";
  if (type === "portfolioMargin") return "portfolioMargin";
  return "disabled";
}

/** Unified 与 Portfolio Margin 共用统一余额口径；其余读态均为分离余额。 */
export function isUnifiedBalanceMode(mode: AccountAbstractionMode): boolean {
  return mode === "unifiedAccount" || mode === "portfolioMargin";
}

/**
 * Perps ⇄ Spot（usdClassTransfer）入口是否出现——trade 页（perps/spot）与 portfolio 顶栏共用
 * 同一份判据（SIGLA-1256）。HL 官方 Portfolio bundle 的判据是 `!isUnified(userState.abstraction)`：
 * unifiedAccount / portfolioMargin 隐藏，其余（Manual = disabled / default / dexAbstraction）显示；
 * 未登录时 abstraction 为空，官方同样显示。
 * 偏差：已连接但模式首帧未到时隐藏——Unified 是多数，先显后撤会让它闪一下。
 */
export function isPerpsSpotTransferVisible(
  address: Address | undefined,
  accountMode: AccountAbstractionMode | undefined,
): boolean {
  if (accountMode === undefined) return address === undefined;
  return !isUnifiedBalanceMode(accountMode);
}

/**
 * `Transfer to Perps` CTA 是否替换下单区的 Place Order 按钮（SIGLA-1282）。判据取自官方 testnet
 * bundle order-submit-button 分支反编译结果：`abstraction === void 0 || abstraction === "disabled"`
 * 且当前 perp dex 的 accountValue 为 0；Unified / Portfolio Margin 恒不显示。accountValue 是否为 0
 * 由调用方（perps context）用 BigNumber 判断后传入——本函数不引入 perps 类型。
 * 偏差：accountMode 未读到时隐藏（已连接但模式首帧未到，同 `isPerpsSpotTransferVisible` 的理由，
 * 这里不需要兼容未连接态——调用方只在下单门已 Ready 时才会算这个判据）。
 */
export function isTransferToPerpsCtaVisible(
  accountMode: AccountAbstractionMode | undefined,
  accountValueIsZero: boolean,
): boolean {
  if (!accountValueIsZero || accountMode === undefined) return false;
  return !isUnifiedBalanceMode(accountMode);
}
