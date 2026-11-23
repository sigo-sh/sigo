import { useLingui } from "@lingui/react/macro";
import { useLocation, useParams, type LinkProps } from "@tanstack/react-router";
import {
  BarChart3,
  Bot,
  CandlestickChart,
  Coins,
  FunctionSquare,
  PieChart,
  Trophy,
  type LucideIcon,
} from "lucide-react";

import { useLastTradeLink } from "@/platform/routing/lastTradeMarket";

/**
 * 导航模型单一来源（ADR-0214 §1）：Sidebar 三种形态共用这一份一级项清单。
 * Bot 为一级导航第一项（ADR-0199 §1 / ADR-0214 §3）。
 */
export interface NavItem {
  readonly key: "bot" | "strategies" | "markets" | "trade" | "portfolio" | "earn" | "leaderboard";
  readonly label: string;
  readonly icon: LucideIcon;
  /** typesafe Link 目标。 */
  readonly link: LinkProps;
  readonly active: boolean;
}

const MATCH = {
  bot: /\/bot(\/|$)/,
  // 策略脚本（SIGLA-1881，稿 web-sidebar：Bot 下方一项）：列表与策略详情
  strategies: /\/strategies(\/|$)/,
  // Outcomes 列表 / 资金费率对比已并入 Markets（ADR-0214 §2）；`outcomes/<slug>` 详情仍归 Markets。
  markets: /\/(markets|outcomes)(\/|$)/,
  trade: /\/trade(\/|$)/,
  portfolio: /\/portfolio(\/|$)/,
  // vaults / staking 已收编为 Earn 的 tab（ADR-0214 §2）；vaults/<addr>、staking/* 子页仍归 Earn。
  earn: /\/(earn|vaults|staking)(\/|$)/,
  leaderboard: /\/leaderboard(\/|$)/,
} as const;

export function useNavItems(): readonly NavItem[] {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const pathname = useLocation().pathname;
  // Trade 回上次访问的交易市场（SIGLA-1089）。
  const tradeLink = useLastTradeLink(locale);
  const on = (key: keyof typeof MATCH) => MATCH[key].test(pathname);

  return [
    {
      key: "bot",
      label: t`Bot`,
      icon: Bot,
      link: { to: "/$locale/bot", params: { locale } },
      active: on("bot"),
    },
    {
      key: "strategies",
      label: t`Strategies`,
      icon: FunctionSquare,
      link: { to: "/$locale/strategies", params: { locale } },
      active: on("strategies"),
    },
    {
      key: "markets",
      label: t`Markets`,
      icon: BarChart3,
      link: { to: "/$locale/markets", params: { locale } },
      active: on("markets"),
    },
    { key: "trade", label: t`Trade`, icon: CandlestickChart, link: tradeLink, active: on("trade") },
    {
      key: "portfolio",
      label: t`Portfolio`,
      icon: PieChart,
      link: { to: "/$locale/portfolio", params: { locale } },
      active: on("portfolio"),
    },
    {
      key: "earn",
      label: t`Earn`,
      icon: Coins,
      link: { to: "/$locale/earn", params: { locale } },
      active: on("earn"),
    },
    {
      key: "leaderboard",
      label: t`Leaderboard`,
      icon: Trophy,
      link: { to: "/$locale/leaderboard", params: { locale } },
      active: on("leaderboard"),
    },
  ];
}
