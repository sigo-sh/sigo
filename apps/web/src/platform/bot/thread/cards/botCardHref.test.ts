import { describe, expect, it } from "vitest";

import { type BotCard, type SettingsTarget } from "@sigla/bot";
import { SETTINGS_TARGETS } from "@sigla/bot/shell";

import { botCardHref } from "./botCardHref";

describe("botCardHref（web，SIGLA-1934）", () => {
  it("每个设置 target 都映射到设置页分组或 Bot 设置页；settings 根落 account 分组", () => {
    const expected: Record<SettingsTarget, string> = {
      settings: "/$locale/settings/account",
      account: "/$locale/settings/account",
      security: "/$locale/settings/security",
      general: "/$locale/settings/general",
      trading: "/$locale/settings/trading",
      bot: "/$locale/bot/settings",
      "bot.trading": "/$locale/bot/settings",
      "bot.models": "/$locale/bot/settings",
      "bot.usage": "/$locale/bot/settings",
      "bot.profile": "/$locale/bot/settings",
    };
    for (const target of SETTINGS_TARGETS) {
      const route = botCardHref({ kind: "settings", target });
      expect(route).not.toBeNull();
      const path =
        route!.to === "/$locale/settings/$section"
          ? route!.to.replace("$section", route!.params.section)
          : route!.to;
      expect(path).toBe(expected[target]);
    }
  });

  it("未知 target / 缺字段 / 不认识的 kind 一律 null（卡片不可点），不猜路由", () => {
    const invalid: unknown[] = [
      { kind: "settings", target: "devices" },
      { kind: "settings", target: "agent" },
      { kind: "settings", target: "/bot/settings" },
      { kind: "settings" },
      { kind: "href", href: "https://evil.example" },
    ];
    for (const card of invalid) expect(botCardHref(card as BotCard)).toBeNull();
  });
});
