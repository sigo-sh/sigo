// bot 回报卡片 → web 路由（SIGLA-1934，ADR-0234 决策 3；同 mobile `botCardHref` 的约定，SIGLA-1623 决策 5）。卡片 payload 只带领域
// 标识，不带 URL——LLM 永不产出路由；设置卡的路由只在这里翻译，非法输入一律 null（卡片不可点），不猜。
// 行情 / 仓位等 hl 卡的 web 跳转仍在各卡内（`tradeLink`），这里暂只收设置卡。
import type { BotCard, SettingsTarget } from "@sigla/bot";
import { isSettingsTarget } from "@sigla/bot/shell";

import type { SettingsSectionId } from "@/pages/settings/settingsModel";

/** TanStack `to` + 除 `locale` 外的 params（`locale` 由渲染处按当前路由补）。 */
export type BotCardRoute =
  | {
      readonly to: "/$locale/settings/$section";
      readonly params: { readonly section: SettingsSectionId };
    }
  | { readonly to: "/$locale/bot/settings"; readonly params: Readonly<Record<string, never>> };

/**
 * 设置项 → 设置页分组 / Bot 设置页。web 的 Bot 设置页没有子分区锚点，`bot.*` 落页面本身。用 `Record` 穷举：target 枚举往后加值时
 * tsc 逼着这里补映射。
 */
const SETTINGS_ROUTES: Readonly<Record<SettingsTarget, BotCardRoute>> = {
  settings: { to: "/$locale/settings/$section", params: { section: "account" } },
  account: { to: "/$locale/settings/$section", params: { section: "account" } },
  security: { to: "/$locale/settings/$section", params: { section: "security" } },
  general: { to: "/$locale/settings/$section", params: { section: "general" } },
  trading: { to: "/$locale/settings/$section", params: { section: "trading" } },
  bot: { to: "/$locale/bot/settings", params: {} },
  "bot.trading": { to: "/$locale/bot/settings", params: {} },
  "bot.models": { to: "/$locale/bot/settings", params: {} },
  "bot.usage": { to: "/$locale/bot/settings", params: {} },
  "bot.profile": { to: "/$locale/bot/settings", params: {} },
};

export function botCardHref(card: BotCard): BotCardRoute | null {
  switch (card.kind) {
    case "settings":
      return isSettingsTarget(card.target) ? SETTINGS_ROUTES[card.target] : null;
    default:
      return null;
  }
}
