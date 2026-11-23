// bot 回报卡片 → 壳内路由（SIGLA-1623 决策 5，SIGLA-1654）。卡片 payload 只带领域 ID（coin / oid / 仓位键），
// 不带 URL 或 href——LLM 永不产出路由；这里是唯一的映射处，非法输入一律 null（卡片不可点），不猜。
//
// 目标是 tab ⇒ `navigate`（切 tab、不叠栈）；目标是 overlay ⇒ `push`。需要先切交易目标的（市场详情 /
// 持仓 / 订单）带上 `target`，由执行侧写入壳级交易目标后再跳；跳 Trade 持仓带 `scrollToPositions`，
// 沿用既有 `TradePositionsScrollIntent`（只有 perps 面注册了持仓面板的滚动目标）。
import type { Href } from "expo-router";

import type { BotCard, SettingsTarget } from "@sigla/bot";
import { isSettingsTarget } from "@sigla/bot/shell";
import { classifyTradeLocator } from "@sigla/shared-kernel";

import type { TradeSurfaceTarget } from "../../../../platform/market-picker/tradeTarget";

export interface BotCardRoute {
  readonly href: Href;
  readonly method: "navigate" | "push";
  readonly target?: TradeSurfaceTarget;
  readonly scrollToPositions?: true;
}

/** 卡片里只认看图面 / 交易面承载得了的两类：outcome 的概率图在别处、M1 研究 tool 也不产出它。 */
function chartableTarget(coin: unknown): TradeSurfaceTarget | null {
  if (typeof coin !== "string" || coin.trim() === "") return null;
  const target = classifyTradeLocator(coin);
  return target.kind === "outcome" ? null : target;
}

/**
 * 设置项 → overlay（SIGLA-1934，ADR-0234 决策 3）。mobile 根页上没有独立 Trading 分组，`trading` 落设置根页。用 `Record` 穷举：
 * target 枚举往后加值时 tsc 逼着这里补映射。
 */
const SETTINGS_HREFS: Readonly<Record<SettingsTarget, Href>> = {
  settings: "/preferences",
  account: "/preferences",
  security: "/settings-security",
  general: "/settings-appearance",
  trading: "/preferences",
  bot: "/bot-settings",
  "bot.trading": "/bot-trading",
  "bot.models": "/bot-models",
  "bot.usage": "/bot-usage",
  "bot.profile": "/bot-profile",
};

export function botCardHref(card: BotCard): BotCardRoute | null {
  switch (card.kind) {
    case "markets":
      // SIGLA-2081 起底栏无 Markets：行情总览 = 分类浏览的 All markets push 页。
      return { href: "/all-markets", method: "push" };
    case "portfolio":
      return { href: "/(tabs)/portfolio", method: "navigate" };
    case "market": {
      const target = chartableTarget(card.coin);
      return target === null ? null : { href: "/chart", method: "push", target };
    }
    case "position": {
      const target = chartableTarget(card.coin);
      if (target?.kind !== "perp") return null;
      return { href: "/(tabs)/trade", method: "navigate", target, scrollToPositions: true };
    }
    case "order": {
      const target = chartableTarget(card.coin);
      if (target === null || !Number.isSafeInteger(card.oid) || card.oid <= 0) return null;
      return target.kind === "perp"
        ? { href: "/(tabs)/trade", method: "navigate", target, scrollToPositions: true }
        : { href: "/(tabs)/trade", method: "navigate", target };
    }
    case "settings":
      // 设置一律是 overlay ⇒ push，返回回到聊天；未知 target（不该出现：解码侧已挡）→ null，卡片不可点。
      return isSettingsTarget(card.target)
        ? { href: SETTINGS_HREFS[card.target], method: "push" }
        : null;
    default:
      return null;
  }
}
