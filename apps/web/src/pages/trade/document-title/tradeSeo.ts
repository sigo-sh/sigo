import { classifyTradeLocator } from "@sigla/shared-kernel";

interface TradeSeo {
  readonly title: string;
  readonly description: string;
}

const TRADE_SEO_COPY = {
  "en-US": {
    perpTitle: (pair: string, coin: string) => `${pair} - Trade ${coin} Perpetual Futures | Sigla`,
    perpDescription: (pair: string) =>
      `Trade ${pair} on Sigla — high-performance perpetual DEX with deep liquidity and low fees.`,
    spotTitle: (pair: string) => `${pair} - Trade Spot | Sigla`,
    spotDescription: (pair: string) =>
      `Trade ${pair} on Sigla — a high-performance spot market with deep liquidity and low fees.`,
  },
  "zh-CN": {
    perpTitle: (pair: string, coin: string) => `${pair} - 交易 ${coin} 永续合约 | Sigla`,
    perpDescription: (pair: string) =>
      `在 Sigla 交易 ${pair} —— 高性能永续 DEX，深度流动性，低手续费。`,
    spotTitle: (pair: string) => `${pair} - 现货交易 | Sigla`,
    spotDescription: (pair: string) => `在 Sigla 交易 ${pair} 现货市场 —— 深度流动性，低手续费。`,
  },
  "zh-TW": {
    perpTitle: (pair: string, coin: string) => `${pair} - 交易 ${coin} 永續合約 | Sigla`,
    perpDescription: (pair: string) =>
      `在 Sigla 交易 ${pair}——高效能永續合約 DEX，具備深度流動性與低手續費。`,
    spotTitle: (pair: string) => `${pair} - 現貨交易 | Sigla`,
    spotDescription: (pair: string) => `在 Sigla 交易 ${pair} 現貨——具備深度流動性與低手續費。`,
  },
  "ja-JP": {
    perpTitle: (pair: string, coin: string) => `${pair} - ${coin}無期限先物を取引 | Sigla`,
    perpDescription: (pair: string) =>
      `Siglaで${pair}を取引。高い処理性能、厚い流動性、低手数料を備えた無期限先物DEXです。`,
    spotTitle: (pair: string) => `${pair} - 現物取引 | Sigla`,
    spotDescription: (pair: string) =>
      `Siglaで${pair}の現物を取引。厚い流動性と低手数料を提供します。`,
  },
  "ko-KR": {
    perpTitle: (pair: string, coin: string) => `${pair} - ${coin} 무기한 선물 거래 | Sigla`,
    perpDescription: (pair: string) =>
      `Sigla에서 ${pair} 거래 — 풍부한 유동성과 낮은 수수료를 제공하는 고성능 무기한 선물 DEX입니다.`,
    spotTitle: (pair: string) => `${pair} - 현물 거래 | Sigla`,
    spotDescription: (pair: string) =>
      `Sigla에서 ${pair} 현물 거래 — 풍부한 유동성과 낮은 수수료를 제공합니다.`,
  },
  "es-LA": {
    perpTitle: (pair: string, coin: string) =>
      `${pair} - Opera futuros perpetuos de ${coin} | Sigla`,
    perpDescription: (pair: string) =>
      `Opera ${pair} en Sigla, un DEX de futuros perpetuos de alto rendimiento, gran liquidez y bajas comisiones.`,
    spotTitle: (pair: string) => `${pair} - Opera spot | Sigla`,
    spotDescription: (pair: string) =>
      `Opera ${pair} en el mercado spot de Sigla con gran liquidez y bajas comisiones.`,
  },
  "de-DE": {
    perpTitle: (pair: string, coin: string) => `${pair} - ${coin}-Perpetuals handeln | Sigla`,
    perpDescription: (pair: string) =>
      `Handle ${pair} auf Sigla, einer leistungsstarken Perpetuals-DEX mit hoher Liquidität und niedrigen Gebühren.`,
    spotTitle: (pair: string) => `${pair} - Spot handeln | Sigla`,
    spotDescription: (pair: string) =>
      `Handle ${pair} am Spotmarkt von Sigla mit hoher Liquidität und niedrigen Gebühren.`,
  },
  "fr-FR": {
    perpTitle: (pair: string, coin: string) =>
      `${pair} - Trader les contrats perpétuels ${coin} | Sigla`,
    perpDescription: (pair: string) =>
      `Tradez ${pair} sur Sigla, un DEX de contrats perpétuels performant, doté d’une forte liquidité et de frais réduits.`,
    spotTitle: (pair: string) => `${pair} - Trading Spot | Sigla`,
    spotDescription: (pair: string) =>
      `Tradez ${pair} sur le marché Spot de Sigla avec une forte liquidité et des frais réduits.`,
  },
  "it-IT": {
    perpTitle: (pair: string, coin: string) =>
      `${pair} - Fai trading sui perpetual ${coin} | Sigla`,
    perpDescription: (pair: string) =>
      `Fai trading su ${pair} su Sigla, un DEX di perpetual ad alte prestazioni con elevata liquidità e commissioni ridotte.`,
    spotTitle: (pair: string) => `${pair} - Trading Spot | Sigla`,
    spotDescription: (pair: string) =>
      `Fai trading su ${pair} nel mercato Spot di Sigla con elevata liquidità e commissioni ridotte.`,
  },
  "pt-PT": {
    perpTitle: (pair: string, coin: string) => `${pair} - Negociar perpetual de ${coin} | Sigla`,
    perpDescription: (pair: string) =>
      `Negocie ${pair} na Sigla, uma DEX de perpetual de alto desempenho, com elevada liquidez e comissões reduzidas.`,
    spotTitle: (pair: string) => `${pair} - Negociar Spot | Sigla`,
    spotDescription: (pair: string) =>
      `Negocie ${pair} no mercado Spot da Sigla, com elevada liquidez e comissões reduzidas.`,
  },
  "tr-TR": {
    perpTitle: (pair: string, coin: string) => `${pair} - ${coin} Perpetual İşlemleri | Sigla`,
    perpDescription: (pair: string) =>
      `Derin likidite ve düşük ücretler sunan yüksek performanslı perpetual DEX Sigla'te ${pair} işlemi yapın.`,
    spotTitle: (pair: string) => `${pair} - Spot İşlemleri | Sigla`,
    spotDescription: (pair: string) =>
      `Derin likidite ve düşük ücretlerle Sigla spot piyasasında ${pair} işlemi yapın.`,
  },
  "ru-RU": {
    perpTitle: (pair: string, coin: string) =>
      `${pair} — торговля бессрочными контрактами ${coin} | Sigla`,
    perpDescription: (pair: string) =>
      `Торгуйте ${pair} на Sigla — высокопроизводительной DEX бессрочных контрактов с глубокой ликвидностью и низкими комиссиями.`,
    spotTitle: (pair: string) => `${pair} — спотовая торговля | Sigla`,
    spotDescription: (pair: string) =>
      `Торгуйте ${pair} на спотовом рынке Sigla с глубокой ликвидностью и низкими комиссиями.`,
  },
  "fil-PH": {
    perpTitle: (pair: string, coin: string) =>
      `${pair} - Mag-trade ng ${coin} Perpetual Futures | Sigla`,
    perpDescription: (pair: string) =>
      `Mag-trade ng ${pair} sa Sigla, isang high-performance perpetual DEX na may malalim na liquidity at mababang fee.`,
    spotTitle: (pair: string) => `${pair} - Mag-trade ng Spot | Sigla`,
    spotDescription: (pair: string) =>
      `Mag-trade ng ${pair} sa Spot market ng Sigla na may malalim na liquidity at mababang fee.`,
  },
  "th-TH": {
    perpTitle: (pair: string, coin: string) => `${pair} - เทรด Perpetual Futures ${coin} | Sigla`,
    perpDescription: (pair: string) =>
      `เทรด ${pair} บน Sigla — Perpetual DEX ประสิทธิภาพสูง สภาพคล่องสูง และค่าธรรมเนียมต่ำ`,
    spotTitle: (pair: string) => `${pair} - เทรด Spot | Sigla`,
    spotDescription: (pair: string) =>
      `เทรด ${pair} ในตลาด Spot ของ Sigla ด้วยสภาพคล่องสูงและค่าธรรมเนียมต่ำ`,
  },
  "vi-VN": {
    perpTitle: (pair: string, coin: string) =>
      `${pair} - Giao dịch hợp đồng vĩnh cửu ${coin} | Sigla`,
    perpDescription: (pair: string) =>
      `Giao dịch ${pair} trên Sigla — DEX hợp đồng vĩnh cửu hiệu suất cao với thanh khoản sâu và phí thấp.`,
    spotTitle: (pair: string) => `${pair} - Giao dịch Spot | Sigla`,
    spotDescription: (pair: string) =>
      `Giao dịch ${pair} trên thị trường Spot của Sigla với thanh khoản sâu và phí thấp.`,
  },
  "id-ID": {
    perpTitle: (pair: string, coin: string) =>
      `${pair} - Trading Perpetual Futures ${coin} | Sigla`,
    perpDescription: (pair: string) =>
      `Trading ${pair} di Sigla, DEX perpetual berperforma tinggi dengan likuiditas mendalam dan biaya rendah.`,
    spotTitle: (pair: string) => `${pair} - Trading Spot | Sigla`,
    spotDescription: (pair: string) =>
      `Trading ${pair} di pasar Spot Sigla dengan likuiditas mendalam dan biaya rendah.`,
  },
  "ms-MY": {
    perpTitle: (pair: string, coin: string) =>
      `${pair} - Dagangkan Niaga Hadapan Kekal ${coin} | Sigla`,
    perpDescription: (pair: string) =>
      `Dagangkan ${pair} di Sigla, DEX kekal berprestasi tinggi dengan kecairan mendalam dan yuran rendah.`,
    spotTitle: (pair: string) => `${pair} - Dagangkan Spot | Sigla`,
    spotDescription: (pair: string) =>
      `Dagangkan ${pair} di pasaran Spot Sigla dengan kecairan mendalam dan yuran rendah.`,
  },
} as const;

function tradeSeoCopy(locale: string) {
  return TRADE_SEO_COPY[locale as keyof typeof TRADE_SEO_COPY] ?? TRADE_SEO_COPY["en-US"];
}

export function buildPerpTradeSeo(locale: string, coin: string): TradeSeo {
  const pair = `${coin}-USDC`;
  const copy = tradeSeoCopy(locale);
  return {
    title: copy.perpTitle(pair, coin),
    description: copy.perpDescription(pair),
  };
}

export function buildSpotTradeTitle(locale: string, pair: string): string {
  return tradeSeoCopy(locale).spotTitle(pair);
}

export function buildStaticTradeSeo(locale: string, coin: string): TradeSeo {
  if (classifyTradeLocator(coin).kind !== "spot") return buildPerpTradeSeo(locale, coin);

  const copy = tradeSeoCopy(locale);
  return {
    title: copy.spotTitle(coin),
    description: copy.spotDescription(coin),
  };
}

export function buildLiveTradeTitle(formattedPrice: string, marketLabel: string): string {
  return `$${formattedPrice} | ${marketLabel} | Sigla`;
}
