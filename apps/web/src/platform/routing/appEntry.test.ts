import { describe, expect, it } from "vitest";

import { appHomeLink, DEFAULT_TRADE_COIN, defaultTradeLink, tradeLink } from "./appEntry";

describe("defaultTradeLink —— 「进 app」的最终落点（SIGLA-358）", () => {
  it("🔴 目标是最终交易页，不是还要再重定向一次的 `/{locale}` 根", () => {
    // 这条正是缺陷现场：landing 曾指 `/{locale}` 根，靠 `$locale_.index` 的 redirect 补落点，
    // 而那条 redirect 只对**未发布 landing 的 locale** 生效 ⇒ `/zh-CN` 点进去反而回到英文 app。
    expect(defaultTradeLink("zh-CN").to).toBe("/$locale/trade/$");
    expect(defaultTradeLink("zh-CN").to).not.toBe("/$locale");
  });

  it("locale 逐字透传——非默认语言不被换成默认", () => {
    expect(defaultTradeLink("zh-CN").params).toEqual({
      locale: "zh-CN",
      _splat: DEFAULT_TRADE_COIN,
    });
    expect(defaultTradeLink("en-US").params.locale).toBe("en-US");
  });
});

describe("tradeLink —— 跨页跳指定 coin 的交易页", () => {
  it("spot coin 的 `/` 逐字进 splat（ADR-0024），locale 透传", () => {
    expect(tradeLink("zh-CN", "HYPE/USDC")).toEqual({
      to: "/$locale/trade/$",
      params: { locale: "zh-CN", _splat: "HYPE/USDC" },
    });
  });
});

describe("appHomeLink —— 登录后首页 = Bot（ADR-0199 §2）", () => {
  it("目标是最终的 Bot 首页，不是 `/{locale}` 中转，locale 逐字透传", () => {
    expect(appHomeLink("zh-CN")).toEqual({ to: "/$locale/bot", params: { locale: "zh-CN" } });
  });
});
