import { describe, expect, it } from "vitest";

import {
  CRYPTO_ASSETS,
  CRYPTO_UPDOWN_ORDER,
  cryptoAssetOrderIndex,
  resolveCryptoAsset,
} from "./cryptoTaxonomy";

/** `resolveCryptoAsset(tags, slug, seriesSlug)` 的三级链（ADR-0079）。 */
describe("resolveCryptoAsset", () => {
  it("① coin tag 命中（最准的一级）", () => {
    expect(resolveCryptoAsset(["crypto", "bitcoin"], "whatever", null)).toBe("btc");
  });

  it("② 无 tag → 落 slug 段别名", () => {
    expect(resolveCryptoAsset([], "btc-updown-5m-1784558400", null)).toBe("btc");
  });

  it("③ 无 tag、slug 也认不出 → 落 seriesSlug", () => {
    expect(resolveCryptoAsset([], "1784558400", "hype-up-or-down-5m")).toBe("hype");
  });

  it("HYPE 的 updown 事件不带任何 coin tag，仍要靠 seriesSlug 认出（本轮修的洞）", () => {
    // 实测：`hype-updown-5m-*` 的 tags[] 无 coin tag（2026-07-20），旧的纯 tag 判据在此返 null。
    expect(resolveCryptoAsset(["crypto", "up-or-down", "5M"], "hype-updown-5m-1784558400", null)) //
      .toBe("hype");
  });

  it("1H 档的**全名**形态也要认出（5M 是 ticker 形态，只列一种会静默漏）", () => {
    expect(resolveCryptoAsset([], "solana-up-or-down-hourly-x", null)).toBe("sol");
    expect(resolveCryptoAsset([], "x", "bitcoin-multi-strikes-hourly")).toBe("btc");
    // ticker 形态同一资产同样命中。
    expect(resolveCryptoAsset([], "sol-up-or-down-4h-x", null)).toBe("sol");
  });

  it("散文式 slug 含 `-bitcoin-` 但主体是 MSTR → tag 优先判对（纯 slug 判据会误判成 BTC）", () => {
    // 实测真实事件（2026-07-20）：官方那套纯 slug 正则在此有同一个洞。
    expect(
      resolveCryptoAsset(
        ["crypto", "microstrategy"],
        "will-microstrategy-announce-selling-any-bitcoin-july-14-20",
        "mstr-sell-weeklies",
      ),
    ).toBe("mstr");
  });

  it("别名锚定分隔符：不撞进更长的词", () => {
    expect(resolveCryptoAsset([], "btcx-up-or-down-5m", null)).toBeNull();
    expect(resolveCryptoAsset([], "x-notbtc-up", null)).toBeNull();
  });

  it("三处都认不出 → null", () => {
    expect(resolveCryptoAsset(["crypto"], "which-companies-fail-2027", null)).toBeNull();
  });
});

describe("cryptoAssetOrderIndex", () => {
  it("curated 序 = 官方前端常量，逐位", () => {
    expect([...CRYPTO_UPDOWN_ORDER]).toEqual(["btc", "eth", "sol", "xrp", "doge", "hype", "bnb"]);
  });

  it("在册且在序里 → 下标；认不出 / 不在序里 → +∞（沉底）", () => {
    expect(cryptoAssetOrderIndex("btc")).toBe(0);
    expect(cryptoAssetOrderIndex("bnb")).toBe(6);
    expect(cryptoAssetOrderIndex(null)).toBe(Number.POSITIVE_INFINITY);
    // MSTR 在名册但不在官方 7 项序里 —— 名册与排序刻意解耦。
    expect(cryptoAssetOrderIndex("mstr")).toBe(Number.POSITIVE_INFINITY);
  });

  it("curated 序里的每个 key 都在名册里（防改一处漏另一处）", () => {
    const keys = new Set(CRYPTO_ASSETS.map((a) => a.key));
    for (const key of CRYPTO_UPDOWN_ORDER) expect(keys.has(key)).toBe(true);
  });
});
