import { describe, expect, it } from "vitest";

import type { PositionShareSnapshot } from "@sigla/perps";
import type { SpotShareSnapshot } from "@sigla/spot";

import type { PerformanceShareSnapshot } from "./performanceShareSnapshot";
import {
  performanceShareDefaultText,
  performanceShareImageFileName,
  performanceShareIntentUrl,
  performanceShareMarketUrl,
} from "./performanceShareTargets";

function snapshot(overrides: Partial<PositionShareSnapshot> = {}): PerformanceShareSnapshot {
  return {
    kind: "perp",
    coin: "BTC",
    displayName: "BTC-USDC",
    isLong: true,
    leverage: 20,
    directionText: "LONG 20X",
    roeText: "+5.12%",
    tone: "profit",
    entryPriceText: "64,231.5",
    markPriceText: "65,000",
    ...overrides,
  };
}

function spotSnapshot(overrides: Partial<SpotShareSnapshot> = {}): SpotShareSnapshot {
  return {
    kind: "spot",
    coin: "HYPE",
    tokenId: "0x7317beb7cceed72ef0b346074cc8e7ab",
    displayName: "HYPE/USDC",
    badgeText: "SPOT",
    roeText: "-60.9%",
    tone: "loss",
    entryPriceText: "68.202",
    markPriceText: "26.700",
    ...overrides,
  };
}

describe("positionShareImageFileName", () => {
  it("按币种 / 方向 / 杠杆成形（下载目录里认得出是哪一单）", () => {
    expect(performanceShareImageFileName(snapshot())).toBe("sigla-btc-long-20x.png");
    expect(
      performanceShareImageFileName(snapshot({ coin: "ETH", isLong: false, leverage: 3 })),
    ).toBe("sigla-eth-short-3x.png");
  });

  it("币种里的非字母数字压成 -（HL 有 kPEPE / @107 这类符号）", () => {
    expect(performanceShareImageFileName(snapshot({ coin: "@107" }))).toBe(
      "sigla--107-long-20x.png",
    );
  });

  it("spot 文件名带币种与 spot 身份，不套用 perps 方向杠杆", () => {
    expect(performanceShareImageFileName(spotSnapshot())).toBe("sigla-hype-spot.png");
  });
});

describe("positionShareMarketUrl", () => {
  it("深链含 locale 段并落到该市场的交易页", () => {
    expect(performanceShareMarketUrl(snapshot(), "https://sigla.pro", "zh-CN")).toBe(
      "https://sigla.pro/zh-CN/trade/BTC",
    );
  });

  it("origin 末尾多余的斜杠不会拼出双斜杠", () => {
    expect(performanceShareMarketUrl(snapshot(), "https://sigla.pro/", "en-US")).toBe(
      "https://sigla.pro/en-US/trade/BTC",
    );
  });

  it("spot 深链保留 BASE/QUOTE 市场身份", () => {
    expect(performanceShareMarketUrl(spotSnapshot(), "https://sigla.pro", "en-US")).toBe(
      "https://sigla.pro/en-US/trade/HYPE/USDC",
    );
  });
});

describe("positionShareDefaultText", () => {
  it("默认文案带方向×杠杆 / 市场 / ROE，且不含 referral 措辞", () => {
    const text = performanceShareDefaultText(snapshot());
    expect(text).toBe("LONG 20X BTC-USDC +5.12% ROE on Sigla");
    expect(text).not.toMatch(/join|ref|invite/i);
  });

  it("spot 默认文案带 SPOT / pair / ROE，且不含资金体量", () => {
    const text = performanceShareDefaultText(spotSnapshot());
    expect(text).toBe("SPOT HYPE/USDC -60.9% ROE on Sigla");
    expect(text).not.toMatch(/size|balance|pnl|\$/i);
  });
});

describe("positionShareIntentUrl", () => {
  it("文案与链接都进 X intent，且经 URL 编码（# / & / 换行不截断）", () => {
    const url = new URL(
      performanceShareIntentUrl("gm #btc & more", "https://sigla.pro/en-US/trade/BTC"),
    );
    expect(url.origin + url.pathname).toBe("https://x.com/intent/tweet");
    expect(url.searchParams.get("text")).toBe("gm #btc & more");
    expect(url.searchParams.get("url")).toBe("https://sigla.pro/en-US/trade/BTC");
  });

  it("文案为空（或只有空白）时只带链接，不留空 text 参数", () => {
    const url = new URL(performanceShareIntentUrl("   ", "https://sigla.pro/en-US/trade/BTC"));
    expect(url.searchParams.has("text")).toBe(false);
    expect(url.searchParams.get("url")).toBe("https://sigla.pro/en-US/trade/BTC");
  });

  it("spot 自定义文案与同一 BASE/QUOTE 深链进入 X intent", () => {
    const marketUrl = performanceShareMarketUrl(spotSnapshot(), "https://sigla.pro", "zh-CN");
    const intent = new URL(performanceShareIntentUrl("自定义 spot 战绩", marketUrl));
    expect(intent.searchParams.get("text")).toBe("自定义 spot 战绩");
    expect(intent.searchParams.get("url")).toBe("https://sigla.pro/zh-CN/trade/HYPE/USDC");
  });
});
