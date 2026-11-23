import { describe, expect, it } from "vitest";

import {
  DESKTOP_BROWSER_INTERNAL_SCHEMES,
  DESKTOP_FINANCE_BASELINE,
  financeSiteMatch,
  financeSitesOf,
  isBrowserInternalUrl,
  normalizeSiteHost,
} from "./desktopFinanceSites";

// H1 资金类名单（SIGLA-2250，规格 `docs/bot/desktop-node.md` §5.1 / ADR-0274 §6）：后缀匹配、底线 ∪ KV、
// KV 坏用底线、三种浏览器内部 scheme。纯函数，执行器与扩展共用。

describe("financeSiteMatch：随包底线", () => {
  it("命中交易所 / 钱包 / Hyperliquid / Sigla，返回命中的 host 后缀", () => {
    expect(financeSiteMatch("https://app.hyperliquid.xyz/trade")).toEqual({
      reason: "finance",
      host: "hyperliquid.xyz",
    });
    expect(financeSiteMatch("https://www.binance.com/en/trade")).toMatchObject({
      reason: "finance",
      host: "binance.com",
    });
    expect(financeSiteMatch("https://app.uniswap.org/#/swap")).toMatchObject({
      host: "uniswap.org",
    });
    expect(financeSiteMatch("https://testnet.sigla.pro/trade")).toMatchObject({
      host: "sigla.pro",
    });
  });

  it("子域按后缀命中；同后缀但多字母不命中（evilbinance.com）", () => {
    expect(financeSiteMatch("https://api.coinbase.com/v2")).toMatchObject({
      host: "coinbase.com",
    });
    expect(financeSiteMatch("https://a.b.c.kraken.com")).toMatchObject({ host: "kraken.com" });
    expect(financeSiteMatch("https://evilbinance.com")).toBeNull();
    expect(financeSiteMatch("https://binance.com.evil.test")).toBeNull();
  });

  it("普通站点、坏 URL、空 host 不命中", () => {
    expect(financeSiteMatch("https://x.com/home")).toBeNull();
    expect(financeSiteMatch("not a url")).toBeNull();
    expect(financeSiteMatch("")).toBeNull();
    expect(financeSiteMatch("about:blank")).toBeNull();
  });
});

describe("financeSiteMatch：底线 ∪ KV financeSites", () => {
  it("KV 追加的站点参与判定（只追加，不减底线）", () => {
    const extra = financeSitesOf(["trade.my-exchange.test"]);
    expect(extra).toEqual(["trade.my-exchange.test"]);
    expect(financeSiteMatch("https://app.trade.my-exchange.test/x", extra)).toEqual({
      reason: "finance",
      host: "trade.my-exchange.test",
    });
    // 底线照旧
    expect(financeSiteMatch("https://binance.com", extra)).toMatchObject({ host: "binance.com" });
  });

  it("KV 条目不规整：坏条目丢弃、host 规整成后缀、切换不了底线", () => {
    const extra = financeSitesOf([
      " HTTPS://WWW.Example-Bank.test/path?x=1 ",
      ".dots.test",
      42,
      null,
      "not a host",
      "",
    ]);
    expect(extra).toEqual(["example-bank.test", "dots.test"]);
    expect(financeSiteMatch("https://online.example-bank.test/transfer", extra)).toMatchObject({
      host: "example-bank.test",
    });
    // 「not a host」被丢掉：不参与匹配，也不影响底线
    expect(financeSiteMatch("https://binance.com", extra)).toMatchObject({ host: "binance.com" });
  });

  it("KV 读不到 / 形状不对 → 空列表，只用底线", () => {
    for (const raw of [undefined, null, "binance.com", { a: 1 }, 7]) {
      expect(financeSitesOf(raw)).toEqual([]);
      expect(financeSiteMatch("https://binance.com", financeSitesOf(raw))).toMatchObject({
        reason: "finance",
      });
    }
  });
});

describe("浏览器内部页（reason: browser_internal）", () => {
  it("chrome: / chrome-extension: / devtools: 三种 scheme 都拦", () => {
    expect(financeSiteMatch("chrome://settings")).toEqual({
      reason: "browser_internal",
      host: "chrome://",
    });
    expect(financeSiteMatch("chrome-extension://abcdefghijklmnop/popup.html")).toEqual({
      reason: "browser_internal",
      host: "chrome-extension://",
    });
    expect(financeSiteMatch("devtools://devtools/bundled/inspector.html")).toEqual({
      reason: "browser_internal",
      host: "devtools://",
    });
    expect(DESKTOP_BROWSER_INTERNAL_SCHEMES).toEqual(["chrome:", "chrome-extension:", "devtools:"]);
    expect(isBrowserInternalUrl("chrome://newtab")).toBe(true);
    expect(isBrowserInternalUrl("https://x.com")).toBe(false);
  });
});

describe("随包底线的形状（GUI 规格复用：每条同时列 host 与 App 标识）", () => {
  it("四类都在，host 规整、app 字段恒在（暂为 null）", () => {
    const hosts = DESKTOP_FINANCE_BASELINE.map((site) => site.host);
    for (const site of DESKTOP_FINANCE_BASELINE) {
      expect(normalizeSiteHost(site.host)).toBe(site.host);
      expect(site).toHaveProperty("app");
    }
    // 中心化交易所 / 银行与支付 / Web 钱包与 DeFi / Hyperliquid 与 Sigla
    expect(hosts).toEqual(expect.arrayContaining(["binance.com", "chase.com", "metamask.io"]));
    expect(hosts).toEqual(
      expect.arrayContaining(["hyperliquid.xyz", "sigla.pro", "coinbase.com", "uniswap.org"]),
    );
    expect(new Set(hosts).size).toBe(hosts.length);
  });
});
