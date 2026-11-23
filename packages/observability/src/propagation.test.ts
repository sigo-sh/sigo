import { describe, expect, it, vi } from "vitest";

import { bindSentryUser, firstPartyTracePropagationTargets } from "./propagation";

const FIRST_PARTY = [
  "https://api.testnet.sigla.pro",
  "https://bot.testnet.sigla.pro/",
  "https://strategy.testnet.sigla.pro",
];

describe("firstPartyTracePropagationTargets", () => {
  const targets = firstPartyTracePropagationTargets([...FIRST_PARTY, undefined, "not a url"]);
  const matches = (url: string) => targets.some((target) => target.test(url));

  it("匹配自家 api / bot / strategy 的 origin（含裸 origin）", () => {
    expect(matches("https://api.testnet.sigla.pro/api/user/v1/me")).toBe(true);
    expect(matches("https://api.testnet.sigla.pro/api/builder/v1/sign")).toBe(true);
    expect(matches("https://bot.testnet.sigla.pro/bots")).toBe(true);
    expect(matches("https://strategy.testnet.sigla.pro")).toBe(true);
  });

  it("排除匿名边缘缓存的公开读端（SIG-45 review #5）", () => {
    for (const url of [
      "https://api.testnet.sigla.pro/api/prediction/v1/trending?limit=20",
      "https://api.testnet.sigla.pro/api/market/v1/coins",
      "https://api.testnet.sigla.pro/api/user/v1/users/alice",
    ]) {
      expect(matches(url)).toBe(false);
    }
    // 同前缀但不是公开读端的路径照常传
    expect(matches("https://api.testnet.sigla.pro/api/user/v1/me/sessions")).toBe(true);
  });

  it("不匹配 HL、Polymarket 与借子串伪装的主机", () => {
    for (const url of [
      "https://api.hyperliquid.xyz/info",
      "https://api.hyperliquid-testnet.xyz/exchange",
      "https://clob.polymarket.com/book",
      "https://api.testnet.sigla.pro.evil.example/x",
      "https://evil.example/?u=https://api.testnet.sigla.pro/",
    ]) {
      expect(matches(url)).toBe(false);
    }
  });
});

describe("bindSentryUser", () => {
  it("初次同步、变化才设、登出清空；返回退订", () => {
    let userId: string | null = "u1";
    let listener: () => void = () => undefined;
    const unsubscribe = vi.fn();
    const setUser = vi.fn();
    const off = bindSentryUser(
      {
        snapshot: () => ({ userId }),
        subscribe: (next) => {
          listener = next;
          return unsubscribe;
        },
      },
      setUser,
    );
    listener();
    userId = null;
    listener();
    off();

    expect(setUser.mock.calls).toEqual([["u1"], [null]]);
    expect(unsubscribe).toHaveBeenCalledOnce();
  });
});
