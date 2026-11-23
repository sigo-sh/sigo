// 「打开交易员」的唯一导航动作（SIGLA-2110 / ADR-0251，与 mobile `useOpenTrader` 同语义）：
// 出现交易员的地方（Leaderboard 行、Bot 交易员卡片等）都调它，不自己拼路由。
// · 地址 → `/traders/<address>`：该页向 server 反查身份，命中公开交易表现的用户会自行 replace 到个人主页；
// · userId → `/users/<userId>`：已命名的 Sigla 用户按身份直进。
// 两条路落到同一个交易员页（一个交易员只有一张脸）。
import { useCallback } from "react";

import { shortenAddress, type Address } from "@sigla/shared-kernel";

import { useLocalizedPath } from "./useLocalizedPath";
import { useNavigate } from "./useNavigate";

/** 打开交易员的入参：任意 HL 地址，或 Sigla 用户的 userId。 */
type TraderTarget = { readonly address: Address } | { readonly userId: string };

/** 交易员页的未本地化路径（分享链接同形：`/traders/<address>`）。 */
function traderPath(target: TraderTarget): string {
  return "userId" in target ? `/users/${target.userId}` : `/traders/${target.address}`;
}

export function useOpenTrader(): (target: TraderTarget) => void {
  const navigate = useNavigate();
  return useCallback((target) => navigate(traderPath(target)), [navigate]);
}

/** 给 `<a href>` 用的本地化路径（⌘/中键开新标签、复制链接都能用）。 */
export function useTraderHref(): (address: Address) => string {
  const localize = useLocalizedPath();
  return useCallback((address) => localize(`/traders/${address}`), [localize]);
}

/**
 * 成交行菜单的交易员端口（ADR-0251）。
 * href 与打开动作都走上面两个唯一入口，调用方不自己拼 `/traders/`。
 */
export function useRecentTradeTraderLinks(): {
  readonly getTraderHref: (address: Address) => string;
  readonly onOpenTrader: (address: Address) => void;
  readonly formatTraderAddress: (address: Address) => string;
} {
  const getTraderHref = useTraderHref();
  const openTrader = useOpenTrader();
  return {
    getTraderHref,
    onOpenTrader: (address) => {
      openTrader({ address });
    },
    formatTraderAddress: shortenAddress,
  };
}
