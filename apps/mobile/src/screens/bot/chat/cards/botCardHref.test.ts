import { describe, expect, it } from "vitest";

import { type BotCard, type SettingsTarget } from "@sigla/bot";
import { SETTINGS_TARGETS } from "@sigla/bot/shell";

import { botCardHref } from "./botCardHref";

describe("botCardHref（SIGLA-1623 决策 5）", () => {
  it("行情总览 ⇒ push All markets 页，不带交易目标（SIGLA-2081）", () => {
    expect(botCardHref({ kind: "markets" })).toEqual({
      href: "/all-markets",
      method: "push",
    });
  });

  it("账户表现 ⇒ navigate 到 Portfolio tab（SIGLA-1824）", () => {
    expect(botCardHref({ kind: "portfolio" })).toEqual({
      href: "/(tabs)/portfolio",
      method: "navigate",
    });
  });

  it("市场详情 ⇒ 先切交易目标再 push 看图 overlay；perp 与 spot 都承载", () => {
    expect(botCardHref({ kind: "market", coin: "BTC" })).toEqual({
      href: "/chart",
      method: "push",
      target: { kind: "perp", locator: "BTC" },
    });
    expect(botCardHref({ kind: "market", coin: "HYPE/USDC" })).toMatchObject({
      method: "push",
      target: { kind: "spot" },
    });
  });

  it("仓位 ⇒ navigate 到 Trade 并沿用持仓滚动意图；builder dex 仓位键同样可用", () => {
    expect(botCardHref({ kind: "position", coin: "ETH" })).toEqual({
      href: "/(tabs)/trade",
      method: "navigate",
      target: { kind: "perp", locator: "ETH" },
      scrollToPositions: true,
    });
    expect(botCardHref({ kind: "position", coin: "xyz:TSLA" })).toMatchObject({
      target: { kind: "perp", locator: "xyz:TSLA" },
      scrollToPositions: true,
    });
  });

  it("挂单 ⇒ perp 定位到持仓 / 订单面板；spot 只切到该市场的交易面", () => {
    expect(botCardHref({ kind: "order", coin: "SOL", oid: 123456 })).toEqual({
      href: "/(tabs)/trade",
      method: "navigate",
      target: { kind: "perp", locator: "SOL" },
      scrollToPositions: true,
    });
    expect(botCardHref({ kind: "order", coin: "HYPE/USDC", oid: 7 })).toEqual({
      href: "/(tabs)/trade",
      method: "navigate",
      target: { kind: "spot", locator: "HYPE/USDC" },
    });
  });

  it("设置项（SIGLA-1934）⇒ 一律 push 对应 overlay；trading 落设置根页", () => {
    const expected: Record<SettingsTarget, string> = {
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
    for (const target of SETTINGS_TARGETS) {
      expect(botCardHref({ kind: "settings", target })).toEqual({
        href: expected[target],
        method: "push",
      });
    }
  });

  it("非法输入一律 null（卡片不可点），不猜路由", () => {
    const invalid: unknown[] = [
      { kind: "market", coin: "" },
      { kind: "market", coin: 42 },
      { kind: "position", coin: "HYPE/USDC" },
      { kind: "order", coin: "BTC", oid: -1 },
      { kind: "order", coin: "BTC", oid: 1.5 },
      { kind: "href", href: "https://evil.example" },
      { kind: "settings", target: "devices" },
      { kind: "settings", target: "/bot-models" },
      { kind: "settings" },
    ];
    for (const card of invalid) expect(botCardHref(card as BotCard)).toBeNull();
  });
});
