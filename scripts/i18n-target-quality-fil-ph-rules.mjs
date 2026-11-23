// fil-PH 译文质量规则。术语判官：`docs/localization/reviews/fil-PH.md` 的 terminology baseline。
// 规则形状见 `i18n-target-quality-locale-rules.mjs` 顶部的注释。
export const RULES = {
  label: "Filipino",
  neverTranslate: ["Arbitrum", "Polygon", "Ethereum", "Apple", "Google"],
  forbiddenTerms: [
    "Bastos",
    "Kilometer",
    "Mabuhay",
    "Ordinasyon",
    "PAMALANG",
    {
      // SIGLA-526 回归：西语 `Posicion` 混进菲律宾语 catalog；菲语作 posisyon。
      pattern: /posicion/i,
      reason: "Posicion 是西班牙语；菲律宾语作 posisyon",
    },
    "Pag-iwas ng mga USDT",
    "Pangkatauan leverage",
    "Kahon",
  ],
  minimumLengthRatio: 0.78,
  terminologyPairs: [
    { source: /\bwallet\b/i, reject: /\bkahon\b/i, reason: "wallet 留英文，不是箱子" },
    { source: /\bsize\b/i, reject: /kilomet|\bkahit\b/i, reason: "Size 留英文，不是长度单位" },
    {
      source: /\border\b/i,
      reject: /ordinasyon|pagkakasunud-sunod/i,
      reason: "Order 留英文，不是圣秩 / 排列顺序",
    },
    { source: /\bmargin\b/i, reject: /pag-iwas/i, reason: "margin 留英文，不是「回避」" },
    { source: /\b(?:fill|filled|fills)\b/i, reject: /punong-puno/i, reason: "fill = na-fill" },
    { source: /\bliquidat/i, reject: /likwido/i, reason: "liquidation 留英文" },
    { source: /\bfunding\b/i, reject: /pagbabayad/i, reason: "funding 留英文，不是「付款」" },
    {
      source: /\b(?:fill|filled|fills)\b/i,
      // baseline 逐字写着 "avoid literal punan"；`magpuno` 是同一个词根的动词形。
      reject: /magpuno|punan|napuna/i,
      reason: "fill = Fill / na-fill，不是「装满」",
    },
    {
      source: /\bspread\b/i,
      reject: /paglatad/i,
      reason: "spread 留英文（baseline），paglatad 是「铺开」",
    },
  ],
  ambiguousCopy: [
    { context: "dialog-action", source: "Close", expected: "Isara" },
    { context: "order-type", source: "Limit", expected: "Limit" },
    { context: "order-type", source: "Market", expected: "Market" },
    { context: "prediction-market-column", source: "Market", expected: "Market" },
    { context: "prediction-market-filter", source: "Market", expected: "Market" },
    { context: "trading-pair-column", source: "Market", expected: "Pair" },
    { context: "", source: "Buy / Long", expected: "Bumili / Long" },
    { context: "", source: "Account Leverage", expected: "Account Leverage" },
    { context: "", source: "Live", expected: "Live" },
    { context: "", source: "LIVE", expected: "LIVE" },
    { context: "", source: "Perps", expected: "Perps" },
    { context: "", source: "Market close", expected: "Market close" },
    { context: "", source: "Size", expected: "Size" },
    { context: "order-quantity", source: "Size", expected: "Size" },
    {
      context: "vault-deposit-capacity",
      source: "Closed",
      expected: "Sarado ang mga deposit",
    },
    { context: "", source: "Account leverage", expected: "Account leverage" },
    { context: "position-action", source: "Close", expected: "Isara ang position" },
    { context: "", source: "Last price", expected: "Huling presyo" },
    { context: "", source: "Limit", expected: "Limit" },
    { context: "", source: "Market", expected: "Merkado" },
    {
      context: "",
      source: "Market close · {rounded}%",
      expected: "Market close · {rounded}%",
    },
    { context: "order-price", source: "Best", expected: "Pinakamagandang presyo" },
  ],
};
