// Spot 市场定位串（SIGLA-1020，ADR-0167）——URL splat ↔ 唯一 SpotMarket。
// 样本取自 2026-10-08 testnet / mainnet spotMeta 与官方站点实测（SIGLA-1006 triage）。
import { describe, expect, it } from "vitest";

import { SpotMarket } from "../../domain/entities/SpotMarket";
import {
  resolveSpotMarketLocator,
  spotMarketLocator,
  spotQuoteDisplayNames,
} from "./spotMarketLocator";

function market(
  wsCoin: string,
  tokenIdx: number,
  name: string,
  quote: string,
  display: { readonly base?: string; readonly quote?: string } = {},
): SpotMarket {
  return new SpotMarket({
    name,
    tokenIdx,
    assetIndex: wsCoin.startsWith("@") ? Number(wsCoin.slice(1)) : 0,
    wsCoin,
    szDecimals: 2,
    quote,
    quoteTokenIdx: 0,
    tokenId: `0x${String(tokenIdx).padStart(32, "0")}`,
    isCanonical: false,
    isStrict: false,
    ...(display.base === undefined ? {} : { baseDisplayName: display.base }),
    ...(display.quote === undefined ? {} : { quoteDisplayName: display.quote }),
  });
}

// testnet 实测拓扑（节选）
const PURR = market("PURR/USDC", 1, "PURR", "USDC");
const HYPE = market("@1035", 1105, "HYPE", "USDC");
const TZERO = market("@1115", 1204, "TZERO", "USDC", { base: "USDT" });
const LITERAL_BTC = market("@50", 69, "BTC", "USDC");
const UNIT = market("@1054", 1129, "UNIT", "USDC", { base: "BTC" });
const UENA = market("@1269", 1397, "UENA", "USDC", { base: "ENA" });
const UUENA = market("@1357", 1474, "UUENA", "USDC", { base: "ENA" });
const UNIT_TZERO = market("@1278", 1129, "UNIT", "TZERO", { base: "BTC", quote: "USDT" });

const TESTNET = [PURR, HYPE, TZERO, LITERAL_BTC, UNIT, UENA, UUENA, UNIT_TZERO];

describe("resolveSpotMarketLocator —— splat → 唯一 spot 市场", () => {
  describe("① 显示名 pair", () => {
    it("testnet USDT/USDC → TZERO/USDC（@1115），已是规范形", () => {
      expect(resolveSpotMarketLocator("USDT/USDC", TESTNET)).toEqual({
        market: TZERO,
        locator: "USDT/USDC",
        isCanonical: true,
      });
    });

    it("显示名撞车取 base token index 最大者：ENA/USDC → UUENA 1474（@1357）", () => {
      expect(resolveSpotMarketLocator("ENA/USDC", TESTNET)?.market).toBe(UUENA);
    });

    it("显示名 BTC/USDC 压过字面 token 69 BTC：→ UNIT 1129（@1054）", () => {
      expect(resolveSpotMarketLocator("BTC/USDC", TESTNET)?.market).toBe(UNIT);
    });

    it("quote 也走显示名：BTC/USDT → UNIT/TZERO（@1278）", () => {
      expect(resolveSpotMarketLocator("BTC/USDT", TESTNET)?.market).toBe(UNIT_TZERO);
    });

    it("mainnet USDT0 计价：HYPE/USDT → @166", () => {
      const hypeUsdt0 = market("@166", 150, "HYPE", "USDT0", { quote: "USDT" });
      const mainnet = [market("@107", 150, "HYPE", "USDC"), hypeUsdt0];
      expect(resolveSpotMarketLocator("HYPE/USDT", mainnet)).toEqual({
        market: hypeUsdt0,
        locator: "HYPE/USDT",
        isCanonical: true,
      });
    });

    it("PURR/USDC（wsCoin 本身就是 pair 形）→ PURR", () => {
      expect(resolveSpotMarketLocator("PURR/USDC", TESTNET)?.market).toBe(PURR);
    });
  });

  describe("② canonical @NNN", () => {
    it("撞车输家经 wsCoin 可达且即规范形：@1269 → UENA", () => {
      expect(resolveSpotMarketLocator("@1269", TESTNET)).toEqual({
        market: UENA,
        locator: "@1269",
        isCanonical: true,
      });
    });

    it("字面 BTC 经 @50 可达", () => {
      expect(resolveSpotMarketLocator("@50", TESTNET)).toEqual({
        market: LITERAL_BTC,
        locator: "@50",
        isCanonical: true,
      });
    });

    it("胜者的 @NNN 解析到同一市场，但规范形是显示名 pair", () => {
      expect(resolveSpotMarketLocator("@1357", TESTNET)).toEqual({
        market: UUENA,
        locator: "ENA/USDC",
        isCanonical: false,
      });
    });
  });

  describe("③ L1 名 pair（旧链接兼容入口）", () => {
    it("TZERO/USDC → TZERO 市场，需 canonicalize 到 USDT/USDC", () => {
      expect(resolveSpotMarketLocator("TZERO/USDC", TESTNET)).toEqual({
        market: TZERO,
        locator: "USDT/USDC",
        isCanonical: false,
      });
    });

    it("UENA/USDC → 撞车输家，规范形落 @1269", () => {
      expect(resolveSpotMarketLocator("UENA/USDC", TESTNET)).toEqual({
        market: UENA,
        locator: "@1269",
        isCanonical: false,
      });
    });

    it("UNIT/TZERO → BTC/USDT", () => {
      expect(resolveSpotMarketLocator("UNIT/TZERO", TESTNET)?.locator).toBe("BTC/USDT");
    });
  });

  describe("④ 未知 splat → null（交 reconciler 走默认回落）", () => {
    it.each([
      ["NOPE/USDC"],
      ["@999999"],
      ["ETH/foo/bar"],
      ["HYPE/USDC/extra"],
      ["/USDC"],
      ["HYPE/"],
      ["@12abc"],
      [""],
      ["   "],
    ])("%j → null", (raw) => {
      expect(resolveSpotMarketLocator(raw, TESTNET)).toBeNull();
    });

    it("市场未就绪（空列表）→ null", () => {
      expect(resolveSpotMarketLocator("USDT/USDC", [])).toBeNull();
    });
  });

  it("首尾空白不影响解析，但不算规范形", () => {
    expect(resolveSpotMarketLocator(" USDT/USDC ", TESTNET)).toEqual({
      market: TZERO,
      locator: "USDT/USDC",
      isCanonical: false,
    });
  });
});

describe("spotMarketLocator —— 市场 → URL coin 段", () => {
  it("显示名胜者 → 显示名 pair", () => {
    expect(spotMarketLocator(TZERO, TESTNET)).toBe("USDT/USDC");
    expect(spotMarketLocator(UUENA, TESTNET)).toBe("ENA/USDC");
    expect(spotMarketLocator(UNIT, TESTNET)).toBe("BTC/USDC");
    expect(spotMarketLocator(PURR, TESTNET)).toBe("PURR/USDC");
  });

  it("撞车输家 → @NNN（选币器两行各自可达）", () => {
    expect(spotMarketLocator(UENA, TESTNET)).toBe("@1269");
    expect(spotMarketLocator(LITERAL_BTC, TESTNET)).toBe("@50");
  });

  it("往返：每个市场的定位串都解析回它自己且为规范形", () => {
    for (const m of TESTNET) {
      const locator = spotMarketLocator(m, TESTNET);
      expect(resolveSpotMarketLocator(locator, TESTNET)).toEqual({
        market: m,
        locator,
        isCanonical: true,
      });
    }
  });
});

describe("spotQuoteDisplayNames —— 计价币 facet 键 → chip 文案", () => {
  it("mainnet USDT0 键显示 USDT，USDC 原样", () => {
    const mainnet = [
      market("@107", 150, "HYPE", "USDC"),
      market("@166", 150, "HYPE", "USDT0", { quote: "USDT" }),
    ];
    expect([...spotQuoteDisplayNames(mainnet)]).toEqual([
      ["USDC", "USDC"],
      ["USDT0", "USDT"],
    ]);
  });
});
