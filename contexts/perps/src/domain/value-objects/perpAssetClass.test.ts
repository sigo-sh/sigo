import { describe, expect, it } from "vitest";

import { MAINNET_HIP3_ANNOTATIONS_2026_09_24 } from "../__fixtures__/mainnetHip3Annotations.2026-09-24";
import { CRYPTO_SUBCLASS_ROSTER } from "./cryptoSubClassRoster";
import { derivePerpAssetClass, normalizeHip3Category } from "./perpAssetClass";

const main = (coin: string) => ({ coin, perpDex: null });
const hip3 = (coin: string) => ({ coin, perpDex: coin.split(":")[0] ?? "" });

describe("normalizeHip3Category", () => {
  it("trim + lowercase 后按五类白名单投影", () => {
    expect(normalizeHip3Category("stocks")).toBe("stocks");
    expect(normalizeHip3Category("FX")).toBe("fx");
    expect(normalizeHip3Category("  Indices ")).toBe("indices");
    expect(normalizeHip3Category("PreIPO")).toBe("preipo");
    expect(normalizeHip3Category("commodities")).toBe("commodities");
  });

  it("别名表：单数 stock 归 stocks", () => {
    expect(normalizeHip3Category("stock")).toBe("stocks");
    expect(normalizeHip3Category(" Stock")).toBe("stocks");
  });

  it("crypto（任意大小写）单独分流", () => {
    expect(normalizeHip3Category("crypto")).toBe("crypto");
    expect(normalizeHip3Category("Crypto")).toBe("crypto");
  });

  it("白名单外的脏值、空串、缺失一律无类别", () => {
    for (const raw of ["rates", "Equities", "RWA", "BIG MEONG", "all", "ai", "test", "", "   "]) {
      expect(normalizeHip3Category(raw)).toBeNull();
    }
    expect(normalizeHip3Category(undefined)).toBeNull();
  });
});

describe("derivePerpAssetClass", () => {
  it("validator 主 dex 恒为 crypto，子类查名单（可多属）", () => {
    expect(derivePerpAssetClass(main("BTC"), undefined)).toEqual({
      assetClass: "crypto",
      subClasses: ["layer1"],
    });
    expect(derivePerpAssetClass(main("INJ"), undefined)).toEqual({
      assetClass: "crypto",
      subClasses: ["layer1", "defi"],
    });
  });

  it("主 dex 不看 annotation：即便有 category 也不改判", () => {
    expect(derivePerpAssetClass(main("BTC"), "stocks")).toEqual({
      assetClass: "crypto",
      subClasses: ["layer1"],
    });
  });

  it("主 dex 名单外的币仍是 crypto，只是没有子类", () => {
    expect(derivePerpAssetClass(main("NEWCOIN"), undefined)).toEqual({
      assetClass: "crypto",
      subClasses: [],
    });
  });

  it("名单补齐官方 2026-09-24 新增的 PONS（defi）与 USELESS（meme）", () => {
    expect(derivePerpAssetClass(main("PONS"), undefined)).toEqual({
      assetClass: "crypto",
      subClasses: ["defi"],
    });
    expect(derivePerpAssetClass(main("USELESS"), undefined)).toEqual({
      assetClass: "crypto",
      subClasses: ["meme"],
    });
  });

  it("HIP-3 按 annotation 归 TradFi 子类", () => {
    expect(derivePerpAssetClass(hip3("xyz:NVDA"), "stocks")).toEqual({
      assetClass: "tradfi",
      subClass: "stocks",
    });
    expect(derivePerpAssetClass(hip3("xyz:JPY"), "FX")).toEqual({
      assetClass: "tradfi",
      subClass: "fx",
    });
    expect(derivePerpAssetClass(hip3("para:AAOI"), "stock")).toEqual({
      assetClass: "tradfi",
      subClass: "stocks",
    });
  });

  it("HIP-3 的 crypto 归 Crypto 但不查主 dex 名单（无子类）", () => {
    expect(derivePerpAssetClass(hip3("para:BTCD"), "crypto")).toEqual({
      assetClass: "crypto",
      subClasses: [],
    });
  });

  it("HIP-3 的 rates / 空串 / 缺失 → 无类别", () => {
    expect(derivePerpAssetClass(hip3("para:10Y"), "rates")).toBeNull();
    expect(derivePerpAssetClass(hip3("io:EWY"), "")).toBeNull();
    expect(derivePerpAssetClass(hip3("io:EWY"), undefined)).toBeNull();
  });

  it("mainnet 2026-09-24 快照：live HIP-3 共 148，141 进 TradFi，7 在其外", () => {
    const live = MAINNET_HIP3_ANNOTATIONS_2026_09_24.filter(([, isDelisted]) => !isDelisted);
    const classes = live.map(([coin, , category]) => ({
      coin,
      assetClass: derivePerpAssetClass(hip3(coin), category ?? undefined),
    }));
    const tradfiBySub = new Map<string, number>();
    const outside: string[] = [];
    for (const { coin, assetClass } of classes) {
      if (assetClass?.assetClass === "tradfi") {
        tradfiBySub.set(assetClass.subClass, (tradfiBySub.get(assetClass.subClass) ?? 0) + 1);
      } else {
        outside.push(coin);
      }
    }

    expect(live).toHaveLength(148);
    // 官方前端规则（无别名表）是 140：spike FINDINGS 的「139」是笔误，它自己的子类小计
    // 119 + 7 + 8 + 3 + 3 = 140。别名表再把 `para:AAOI`（stock）收进 stocks。
    expect([...tradfiBySub.values()].reduce((a, b) => a + b, 0)).toBe(141);
    expect(Object.fromEntries(tradfiBySub)).toEqual({
      stocks: 120,
      indices: 7,
      commodities: 8,
      fx: 3,
      preipo: 3,
    });
    expect(outside.sort()).toEqual([
      "io:EWY",
      "para:10Y",
      "para:ANSEM",
      "para:BTCD",
      "para:OTHERS",
      "para:TOTAL2",
      "para:TREAD",
    ]);
  });
});

describe("CRYPTO_SUBCLASS_ROSTER", () => {
  it("名单只收主 dex 裸 coin，不含 HIP-3 前缀", () => {
    for (const coins of Object.values(CRYPTO_SUBCLASS_ROSTER)) {
      for (const coin of coins) expect(coin).not.toContain(":");
    }
  });

  it("六个子类齐全，每类内不重复", () => {
    expect(Object.keys(CRYPTO_SUBCLASS_ROSTER).sort()).toEqual([
      "ai",
      "defi",
      "gaming",
      "layer1",
      "layer2",
      "meme",
    ]);
    for (const coins of Object.values(CRYPTO_SUBCLASS_ROSTER)) {
      expect(new Set(coins).size).toBe(coins.length);
    }
  });
});
