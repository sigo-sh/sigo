import { describe, expect, it } from "vitest";

import { MAINNET_HIP3_ANNOTATIONS_2026_09_24 } from "../__fixtures__/mainnetHip3Annotations.2026-09-24";
import { deriveDiscoverablePerpDexes, isDiscoverablePerpMarket } from "./discoverablePerpDex";

interface MarketStub {
  readonly coin: string;
  readonly perpDex: string | null;
  readonly isDelisted: boolean;
}

const market = (coin: string, isDelisted = false): MarketStub => {
  const [dex, symbol] = coin.split(":");
  return { coin, perpDex: symbol === undefined ? null : (dex ?? null), isDelisted };
};

describe("deriveDiscoverablePerpDexes", () => {
  it("至少 1 个 live 资产归入 Crypto 或 TradFi 的 HIP-3 dex 才可发现", () => {
    const markets = [
      market("BTC"),
      market("xyz:NVDA"),
      market("para:BTCD"),
      market("rates:10Y"),
      market("junk:FOO"),
    ];
    const categories = new Map([
      ["xyz:NVDA", "stocks"],
      ["para:BTCD", "crypto"],
      ["rates:10Y", "rates"],
    ]);

    expect([...deriveDiscoverablePerpDexes(markets, categories)]).toEqual(["xyz", "para"]);
  });

  it("只有 delisted 资产带类别的 dex 不可发现", () => {
    const markets = [market("vntl:OPENAI", true), market("vntl:NEW")];
    const categories = new Map([["vntl:OPENAI", "preipo"]]);

    expect(deriveDiscoverablePerpDexes(markets, categories).size).toBe(0);
  });

  it("类别脏值按归一化规则判：FX 大写 / stock 单数可发现，空串不可", () => {
    const markets = [market("a:JPY"), market("b:AAOI"), market("c:X")];
    const categories = new Map([
      ["a:JPY", "FX"],
      ["b:AAOI", "stock"],
      ["c:X", ""],
    ]);

    expect([...deriveDiscoverablePerpDexes(markets, categories)]).toEqual(["a", "b"]);
  });

  it("categories 未到（undefined）时没有 HIP-3 dex 可发现，主 dex 不受影响", () => {
    expect(deriveDiscoverablePerpDexes([market("xyz:NVDA")], undefined).size).toBe(0);
    expect(isDiscoverablePerpMarket(market("BTC"), new Set())).toBe(true);
  });

  it("mainnet 2026-09-24 快照：可发现 HIP-3 dex = xyz / para / mkts / io", () => {
    const markets = MAINNET_HIP3_ANNOTATIONS_2026_09_24.map(([coin, isDelisted]) =>
      market(coin, isDelisted),
    );
    const categories = new Map(
      MAINNET_HIP3_ANNOTATIONS_2026_09_24.flatMap(([coin, , category]) =>
        category === null ? [] : [[coin, category] as const],
      ),
    );

    expect([...deriveDiscoverablePerpDexes(markets, categories)].sort()).toEqual([
      "io",
      "mkts",
      "para",
      "xyz",
    ]);
  });
});

describe("isDiscoverablePerpMarket", () => {
  const hip3Dexes = new Set(["xyz"]);

  it("主 dex 与可发现 dex 的 live 资产全部进入（含无类别的）", () => {
    expect(isDiscoverablePerpMarket(market("BTC"), hip3Dexes)).toBe(true);
    expect(isDiscoverablePerpMarket(market("xyz:UNLABELED"), hip3Dexes)).toBe(true);
  });

  it("delisted 资产与非可发现 dex 的资产不进", () => {
    expect(isDiscoverablePerpMarket(market("BTC", true), hip3Dexes)).toBe(false);
    expect(isDiscoverablePerpMarket(market("xyz:OLD", true), hip3Dexes)).toBe(false);
    expect(isDiscoverablePerpMarket(market("junk:FOO"), hip3Dexes)).toBe(false);
  });
});
