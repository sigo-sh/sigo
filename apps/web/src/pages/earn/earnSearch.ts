/**
 * Earn 路由的 search 契约（Vaults / Staking / Lend 分组 tab）。独立成文件：非 lazy 路由文件要
 * import 它做 `validateSearch`，只许 server-safe 的轻依赖。
 */
export const EARN_TABS = ["vaults", "staking", "lend"] as const;
export type EarnTab = (typeof EARN_TABS)[number];

export const DEFAULT_EARN_TAB: EarnTab = "vaults";

export interface EarnSearch {
  readonly tab?: EarnTab;
}

export function isEarnTab(value: unknown): value is EarnTab {
  return EARN_TABS.some((tab) => tab === value);
}

/** 非法值丢弃（回落默认），不报错——分享出去的旧链接不该白屏。 */
export function validateEarnSearch(search: Record<string, unknown>): EarnSearch {
  const { tab } = search;
  return isEarnTab(tab) ? { tab } : {};
}
