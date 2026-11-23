// Earn 屏子 tab 的路由契约（SIGLA-1045）：子 tab 状态 = URL 参数 `tab`，不另存 state。
// 入口与屏内切换走同一份字面量，拼错由 tsc 当场拦下；屏内读参数时非法值回落默认 `earn`。
// Leaderboard 自 SIG-159 起是一级路由 `/leaderboard`（与 web 同名），不再是本屏子 tab。
import type { Href } from "expo-router";

/** 顺序即屏上从左到右的顺序（对应 web Earn 页的 Lend / Vaults / Staking）。 */
export const EARN_SCREEN_TABS = ["earn", "vaults", "staking"] as const;

export type EarnScreenTab = (typeof EARN_SCREEN_TABS)[number];

const DEFAULT_EARN_SCREEN_TAB: EarnScreenTab = "earn";

const EARN_SCREEN_TAB_SET: ReadonlySet<string> = new Set(EARN_SCREEN_TABS);

function isEarnScreenTab(value: string): value is EarnScreenTab {
  return EARN_SCREEN_TAB_SET.has(value);
}

/** URL 参数 → 当前子 tab。缺省、重复参数（数组）与未知值一律回落 `earn`。 */
export function resolveEarnScreenTab(param: string | string[] | undefined): EarnScreenTab {
  return typeof param === "string" && isEarnScreenTab(param) ? param : DEFAULT_EARN_SCREEN_TAB;
}

/** 跳到 Earn 屏某个子 tab 的目标地址；Earn 是 root Stack 的 push 页（SIGLA-2081），调用方用 `router.push`。 */
export function earnHref(tab: EarnScreenTab): Href {
  return { pathname: "/earn", params: { tab } };
}
