// th-TH 译文质量规则。术语判官：`docs/localization/reviews/th-TH.md` 的 terminology baseline。
// 规则形状见 `i18n-target-quality-locale-rules.mjs` 顶部的注释。
export const RULES = {
  label: "Thai",
  neverTranslate: [
    "Arbitrum",
    "Polygon",
    "Ethereum",
    "Apple",
    "Google",
    "TradingView",
    "USDC.e",
    "USDT",
    "PnL",
    "TP/SL",
    "TWAP",
    "APR",
    "TVL",
    "Spot",
    "Perps",
    "Long",
    "Short",
    "Vault",
  ],
  forbiddenTerms: [
    "กระเป๋าเป้",
    "กระเป๋าสตางค์",
    "กำลังใช้งาน",
    "ขีดเงิน",
    "ค่าบริการก่อสร้าง",
    "ครับ",
    "ค่ะ",
    "มาร์จิน",
  ],
  foreignScript: /[぀-ヿ㐀-鿿Ѐ-ӿ가-힯]|�/u,
  minimumLengthRatio: 0.42,
  terminologyPairs: [
    {
      source: /\bwallet\b/i,
      reject: /กระเป๋าเป้|กระเป๋าสตางค์/,
      reason: "wallet = กระเป๋าเงิน（baseline）",
    },
    {
      source: /\b(?:agent|master|main|API) wallet\b/i,
      reject: /\bAgent\b|\bMaster\b/,
      reason: "wallet 角色名要译出来，不能只留英文角色词",
    },
    {
      source: /\border\b/i,
      reject: /ระเบียบ|หนังสือสั่งซื้อ/,
      reason: "order = คำสั่ง，不是规章 / 采购单",
    },
    { source: /\bleverage\b/i, reject: /การใช้หุ้น|ผลกระทบ/, reason: "leverage = เลเวอเรจ" },
    {
      source: /\bfunding\b/i,
      reject: /การเงิน|การสนับสนุน/,
      // 泰语不分词，「การจัดการเงิน」里恰好含子串「การเงิน」。这条源串的 funding 是「资金操作」
      // 而非 funding rate，译文本身合规，属于分词造成的误伤。
      exceptSources: {
        "Spot account summary and funding actions":
          "此处 funding 指资金存取操作，非 funding rate；泰语无词边界，「การจัดการเงิน」被子串误命中",
      },
      reason: "funding（费率）留英文，不是企业融资",
    },
    {
      source: /\b(?:fill|filled|fills)\b/i,
      reject: /เติมเต็ม|ผ้าครบ/,
      reason: "fill = การจับคู่คำสั่ง",
    },
    {
      source: /\bmargin\b/i,
      reject: /ขีดเงิน/,
      reason: "margin = มาร์จิ้น（baseline）",
    },
    { source: /\bvaults?\b/i, reject: /วอล์ท|วอลเล็ต|กองทุน/, reason: "Vault 留英文" },
    { source: /\bmark price\b/i, reject: /ราคาตรา/, reason: "mark price = ราคามาร์ก" },
    {
      source: /builder fee/i,
      reject: /ค่าบริการก่อสร้าง|ผู้สร้าง/,
      reason: "builder fee = ค่าธรรมเนียม Builder",
    },
  ],
  ambiguousCopy: [
    { context: "dialog-action", source: "Close", expected: "ปิด" },
    { context: "order-type", source: "Limit", expected: "Limit" },
    { context: "order-type", source: "Market", expected: "Market" },
    { context: "prediction-market-column", source: "Market", expected: "ตลาด" },
    { context: "prediction-market-filter", source: "Market", expected: "ตลาด" },
    { context: "trading-pair-column", source: "Market", expected: "คู่เทรด" },
    { context: "", source: "Live", expected: "ไลฟ์" },
    { context: "", source: "LIVE", expected: "ไลฟ์" },
    { context: "vault-deposit-capacity", source: "Closed", expected: "ปิดรับฝาก" },
    { context: "order-price", source: "Best", expected: "ราคาดีที่สุด" },
  ],
};
