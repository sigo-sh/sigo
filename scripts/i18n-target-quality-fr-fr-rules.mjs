// fr-FR 译文质量规则。术语判官：`docs/localization/reviews/fr-FR.md` 的 terminology baseline。
// 规则形状见 `i18n-target-quality-locale-rules.mjs` 顶部的注释。
export const RULES = {
  label: "French",
  neverTranslate: ["Arbitrum", "Polygon", "Ethereum", "Apple", "Google"],
  forbiddenTerms: [
    "caisse",
    "coffre",
    "courte durée",
    "dérapage",
    "Elle est",
    "équilibre",
    "fictive remplie",
    "frais de construction",
    "frais de constructeur",
    "glissement",
    "Je ",
    "Le coupable",
    "Les auteurs",
    "monde criminel",
    {
      // `portefeuille` 是 wallet 的错译（baseline：wallet 留英文），但同时是 **portfolio** 的正解
      // （`Marge de portefeuille` / `Valeur du portefeuille`）。无条件子串匹配只能在漏报与误伤
      // 之间二选一，故按源串收窄：源里出现 portfolio 就不判（SIGLA-532）。
      pattern: /portefeuille/i,
      unlessSource: /\bportfolio\b/i,
      reason: "wallet 留英文；portefeuille 只用于 portfolio",
    },
    "proximité",
    "redevable",
    "rempliss",
    "taxe",
    "Tu ",
    "Ton ",
    "Value",
    "Vivre",
    "voûte",
  ],
  minimumLengthRatio: 0.62,
  terminologyPairs: [
    {
      source: /\border\b/i,
      // SIGLA-526 回归：`ordre` 以元音开头，`de ordre` / `de la ordre` 缺省音省略（d’ordre）。
      reject: /\bde ordre\b|\bde la ordre\b|\bde le ordre\b/i,
      reason: "缺省音省略：应作 d’ordre / de l’ordre",
    },
    {
      source: /\b(?:fill|filled|fills)\b/i,
      reject: /rempliss|\brempli\b/i,
      reason: "fill = exécution",
    },
    {
      source: /\bfunding\b/i,
      reject: /financement/i,
      reason: "funding 留英文（baseline）",
    },
    {
      source: /\bspread\b/i,
      reject: /répandre|propag|étal/i,
      reason: "spread 留英文（baseline）",
    },
    {
      source: /\bvaults?\b/i,
      reject: /\bco(?:ffre|ffre-fort)\b|voûte|\bcaisse\b/i,
      reason: "Vault 留英文",
    },
    {
      source: /builder fee/i,
      reject: /frais de construct/i,
      reason: "builder fee = frais de builder",
    },
  ],
  ambiguousCopy: [
    { context: "dialog-action", source: "Close", expected: "Fermer" },
    { context: "order-type", source: "Limit", expected: "Limite" },
    { context: "order-type", source: "Market", expected: "Marché" },
    { context: "prediction-market-column", source: "Market", expected: "Marché" },
    { context: "prediction-market-filter", source: "Market", expected: "Marché" },
    { context: "trading-pair-column", source: "Market", expected: "Paire" },
    { context: "", source: "Buy / Long", expected: "Acheter / Long" },
    { context: "", source: "Live", expected: "En direct" },
    { context: "", source: "LIVE", expected: "En direct" },
    { context: "", source: "Market close", expected: "Clôture au marché" },
    { context: "", source: "Size", expected: "Quantité" },
    { context: "order-quantity", source: "Size", expected: "Quantité" },
    {
      context: "vault-deposit-capacity",
      source: "Closed",
      expected: "Dépôts fermés",
    },
    { context: "position-action", source: "Close", expected: "Clôturer la position" },
    { context: "", source: "Last price", expected: "Dernier prix" },
    { context: "", source: "Limit", expected: "Limite" },
    { context: "", source: "Market", expected: "Marché" },
    {
      context: "",
      source: "Market close · {rounded}%",
      expected: "Clôture au marché · {rounded}%",
    },
  ],
};
