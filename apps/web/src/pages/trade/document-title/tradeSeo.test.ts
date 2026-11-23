import { describe, expect, it } from "vitest";

import { buildLiveTradeTitle, buildStaticTradeSeo } from "./tradeSeo";

describe("tradeSeo", () => {
  it("perp 静态标题保留交易对与永续语义", () => {
    expect(buildStaticTradeSeo("en-US", "ETH").title).toBe(
      "ETH-USDC - Trade ETH Perpetual Futures | Sigla",
    );
  });

  it("spot 静态标题不复用 perp 文案", () => {
    expect(buildStaticTradeSeo("en-US", "PURR/USDC").title).toBe("PURR/USDC - Trade Spot | Sigla");
    expect(buildStaticTradeSeo("zh-CN", "PURR/USDC").title).toBe("PURR/USDC - 现货交易 | Sigla");
    expect(buildStaticTradeSeo("ko-KR", "PURR/USDC").title).toBe("PURR/USDC - 현물 거래 | Sigla");
  });

  it("韩语永续合约 SEO 保留交易对与币种", () => {
    expect(buildStaticTradeSeo("ko-KR", "ETH").title).toBe(
      "ETH-USDC - ETH 무기한 선물 거래 | Sigla",
    );
  });

  it("拉美西语 SEO 区分永续与现货市场", () => {
    expect(buildStaticTradeSeo("es-LA", "ETH").title).toBe(
      "ETH-USDC - Opera futuros perpetuos de ETH | Sigla",
    );
    expect(buildStaticTradeSeo("es-LA", "PURR/USDC").title).toBe("PURR/USDC - Opera spot | Sigla");
  });

  it("德语 SEO 区分永续与现货市场", () => {
    expect(buildStaticTradeSeo("de-DE", "ETH").title).toBe(
      "ETH-USDC - ETH-Perpetuals handeln | Sigla",
    );
    expect(buildStaticTradeSeo("de-DE", "PURR/USDC").title).toBe(
      "PURR/USDC - Spot handeln | Sigla",
    );
  });

  it("法语 SEO 区分永续与现货市场", () => {
    expect(buildStaticTradeSeo("fr-FR", "ETH").title).toBe(
      "ETH-USDC - Trader les contrats perpétuels ETH | Sigla",
    );
    expect(buildStaticTradeSeo("fr-FR", "PURR/USDC").title).toBe(
      "PURR/USDC - Trading Spot | Sigla",
    );
  });

  it("意大利语 SEO 区分永续与现货市场", () => {
    expect(buildStaticTradeSeo("it-IT", "ETH").title).toBe(
      "ETH-USDC - Fai trading sui perpetual ETH | Sigla",
    );
    expect(buildStaticTradeSeo("it-IT", "PURR/USDC").title).toBe(
      "PURR/USDC - Trading Spot | Sigla",
    );
  });

  it("葡萄牙语 SEO 区分永续与现货市场", () => {
    expect(buildStaticTradeSeo("pt-PT", "ETH").title).toBe(
      "ETH-USDC - Negociar perpetual de ETH | Sigla",
    );
    expect(buildStaticTradeSeo("pt-PT", "PURR/USDC").title).toBe(
      "PURR/USDC - Negociar Spot | Sigla",
    );
    expect(buildStaticTradeSeo("tr-TR", "ETH").title).toBe(
      "ETH-USDC - ETH Perpetual İşlemleri | Sigla",
    );
    expect(buildStaticTradeSeo("tr-TR", "PURR/USDC").title).toBe(
      "PURR/USDC - Spot İşlemleri | Sigla",
    );
    expect(buildStaticTradeSeo("ru-RU", "ETH").title).toBe(
      "ETH-USDC — торговля бессрочными контрактами ETH | Sigla",
    );
    expect(buildStaticTradeSeo("ru-RU", "PURR/USDC").title).toBe(
      "PURR/USDC — спотовая торговля | Sigla",
    );
    expect(buildStaticTradeSeo("fil-PH", "ETH").title).toBe(
      "ETH-USDC - Mag-trade ng ETH Perpetual Futures | Sigla",
    );
    expect(buildStaticTradeSeo("fil-PH", "PURR/USDC").title).toBe(
      "PURR/USDC - Mag-trade ng Spot | Sigla",
    );
    expect(buildStaticTradeSeo("th-TH", "ETH").title).toBe(
      "ETH-USDC - เทรด Perpetual Futures ETH | Sigla",
    );
    expect(buildStaticTradeSeo("th-TH", "PURR/USDC").title).toBe("PURR/USDC - เทรด Spot | Sigla");
    expect(buildStaticTradeSeo("vi-VN", "ETH").title).toBe(
      "ETH-USDC - Giao dịch hợp đồng vĩnh cửu ETH | Sigla",
    );
    expect(buildStaticTradeSeo("vi-VN", "PURR/USDC").title).toBe(
      "PURR/USDC - Giao dịch Spot | Sigla",
    );
    expect(buildStaticTradeSeo("id-ID", "ETH").title).toBe(
      "ETH-USDC - Trading Perpetual Futures ETH | Sigla",
    );
    expect(buildStaticTradeSeo("id-ID", "PURR/USDC").title).toBe(
      "PURR/USDC - Trading Spot | Sigla",
    );
    expect(buildStaticTradeSeo("ms-MY", "ETH").title).toBe(
      "ETH-USDC - Dagangkan Niaga Hadapan Kekal ETH | Sigla",
    );
    expect(buildStaticTradeSeo("ms-MY", "PURR/USDC").title).toBe(
      "PURR/USDC - Dagangkan Spot | Sigla",
    );
  });

  it("实时标题使用格式化价格和市场名", () => {
    expect(buildLiveTradeTitle("3,125.4", "ETH-USDC")).toBe("$3,125.4 | ETH-USDC | Sigla");
  });
});
