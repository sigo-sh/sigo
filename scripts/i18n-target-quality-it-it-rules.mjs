// it-IT 译文质量规则。术语判官：`docs/localization/reviews/it-IT.md` 的 terminology baseline。
// 规则形状见 `i18n-target-quality-locale-rules.mjs` 顶部的注释。
export const RULES = {
  label: "Italian",
  neverTranslate: ["Arbitrum", "Polygon", "Ethereum", "Apple", "Google"],
  forbiddenTerms: [
    "- Il colpevole",
    "Casseforti",
    "caveau",
    "Confirmazione",
    "Equità contabili",
    "fideiussore riempito",
    "finanziamento",
    "Perpetratori",
    "Prezzo di marchio",
    "prezzo di marchio",
    "riempiment",
    "riempit",
    "tassa costruttore",
  ],
  minimumLengthRatio: 0.62,
  terminologyPairs: [
    { source: /\bwallet\b/i, reject: /portafogli/i, reason: "wallet 留英文（baseline）" },
    { source: /\bvaults?\b/i, reject: /caveau|cassafort|\bvolte\b/i, reason: "Vault 留英文" },
    {
      source: /\bperps?\b/i,
      reject: /perpetr|colpevol|capannon|incarcer/i,
      reason: "Perps 留英文，不是「犯人 / 库房」",
    },
    {
      source: /\bmark price\b/i,
      reject: /marchio|contrassegno/i,
      reason: "mark price = prezzo mark",
    },
    { source: /\border\b/i, reject: /ordinanza/i, reason: "order = ordine，不是行政命令" },
    {
      source: /\bspread\b/i,
      reject: /distribuzione|diffusione/i,
      reason: "spread 留英文（baseline）",
    },
    { source: /\b(?:fill|filled|fills)\b/i, reject: /riemp/i, reason: "fill = esecuzione" },
    { source: /\bsize\b/i, reject: /dimension/i, reason: "Size = quantità，不是物理尺寸" },
    {
      source: /\b(?:long|short)\b/i,
      reject: /lung[oa]|cort[oa]|breve/i,
      reason: "Long / Short 留英文",
    },
    {
      source: /builder fee/i,
      reject: /costruttore|\btassa\b/i,
      reason: "builder fee = commissione del builder，不是建筑税",
    },
    {
      // SIGLA-526：句首小写 `ordine`（机翻把句子切碎后忘了首字母大写）。
      source: /\border\b/i,
      // 源串本身就是小写片段时（按钮里的 `order value` 之类），译文首字母小写不是缺陷。
      unlessSource: /^[a-z]/,
      reject: /^ordine|[.!?]\s+ordine/,
      reason: "句首 ordine 必须大写（SIGLA-526 回归）",
    },
  ],
  ambiguousCopy: [
    { context: "brand-initial", source: "B", expected: "B" },
    { context: "dialog-action", source: "Close", expected: "Chiudi" },
    { context: "order-type", source: "Limit", expected: "Limite" },
    { context: "order-type", source: "Market", expected: "Mercato" },
    { context: "prediction-market-column", source: "Market", expected: "Mercato" },
    { context: "prediction-market-filter", source: "Market", expected: "Mercato" },
    { context: "trading-pair-column", source: "Market", expected: "Coppia" },
    { context: "", source: "Buy / Long", expected: "Acquista / Long" },
    { context: "", source: "Market close", expected: "Chiusura a mercato" },
    { context: "", source: "Size", expected: "Quantità" },
    { context: "order-quantity", source: "Size", expected: "Quantità" },
    {
      context: "vault-deposit-capacity",
      source: "Closed",
      expected: "Depositi chiusi",
    },
    { context: "position-action", source: "Close", expected: "Chiudi posizione" },
    { context: "", source: "Last price", expected: "Ultimo prezzo" },
    { context: "", source: "Limit", expected: "Limite" },
    { context: "", source: "Market", expected: "Mercato" },
    {
      context: "",
      source: "Market close · {rounded}%",
      expected: "Chiusura a mercato · {rounded}%",
    },
  ],
};
