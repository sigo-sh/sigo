import { describe, expect, it } from "vitest";

import { isStrictSpotToken } from "./strictSpotTokenIds";

describe("isStrictSpotToken", () => {
  it("分别命中 mainnet 与 testnet 的官方 Strict Market tokenId", () => {
    expect(isStrictSpotToken("mainnet", "0xc1fb593aeffbeb02f85e0308e9956a90")).toBe(true);
    expect(isStrictSpotToken("testnet", "0x7317beb7cceed72ef0b346074cc8e7ab")).toBe(true);
  });

  it("mainnet 独有 tokenId（TREAD）只在 mainnet 命中", () => {
    expect(isStrictSpotToken("mainnet", "0xc03b5b39372b9daa292adc59a8568263")).toBe(true);
    expect(isStrictSpotToken("testnet", "0xc03b5b39372b9daa292adc59a8568263")).toBe(false);
  });

  it("tokenId 未命中当前网络白名单时返回 false", () => {
    expect(isStrictSpotToken("mainnet", "0x7317beb7cceed72ef0b346074cc8e7ab")).toBe(false);
  });

  it("tokenId 缺失时返回 false，不使用 isCanonical 等 fallback", () => {
    expect(isStrictSpotToken("testnet", undefined)).toBe(false);
  });
});
