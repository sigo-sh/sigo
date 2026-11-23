// pt-PT 译文质量规则。术语判官：`docs/localization/reviews/pt-PT.md` 的 terminology baseline。
// 规则形状见 `i18n-target-quality-locale-rules.mjs` 顶部的注释。
export const RULES = {
  label: "Portuguese",
  neverTranslate: ["Arbitrum", "Polygon", "Ethereum", "Apple", "Google"],
  forbiddenTerms: [
    "Agente Wallet",
    "aplicativo",
    "balanço",
    "cartão de crédito",
    "centavos",
    "cofre",
    "comércio",
    "dimensão",
    "encomenda",
    "financiamento",
    "gatilho",
    "gerenciar",
    "Perpetrador",
    "porteira",
    "preenchid",
    "preço de marca",
    "retirada",
    "taxa de construção",
  ],
  terminologyPairs: [
    {
      source: /\border\b|\bdeposit\b/i,
      // SIGLA-526 回归：`Quick Order amount` 曾是 `Imposto…`（税）、`Deposit amount` 是
      // `Imposto de depósito`。但 `Imposto` 本身是 tax 的正解——预测市场分类 `Taxes` 就译作
      // `Impostos`——所以按源串收窄，只在 order / deposit 语境下判红。
      reject: /\bImposto/i,
      reason: "order / deposit 语境里的 Imposto 是把 amount 读成了「税」",
    },
    { source: /\border\b/i, reject: /\bComenda\b/i, reason: "Comenda 是勋位，不是交易 order" },
    { source: /\bspread\b/i, reject: /espalha|difus/i, reason: "spread 留英文（baseline）" },
    { source: /\b(?:fill|filled|fills)\b/i, reject: /preenchid/i, reason: "fill = execução" },
    {
      source: /\bmark price\b/i,
      reject: /preço de marca/i,
      reason: "mark price = preço de referência",
    },
    { source: /\bsize\b/i, reject: /dimensão/i, reason: "Size = quantidade，不是物理尺寸" },
    {
      source: /builder fee/i,
      reject: /taxa de construção/i,
      reason: "builder fee = comissão do builder",
    },
  ],
  ambiguousCopy: [
    { context: "brand-initial", source: "B", expected: "B" },
    { context: "dialog-action", source: "Close", expected: "Fechar" },
    { context: "order-type", source: "Limit", expected: "Limite" },
    { context: "order-type", source: "Market", expected: "Mercado" },
    { context: "prediction-market-column", source: "Market", expected: "Mercado" },
    { context: "prediction-market-filter", source: "Market", expected: "Mercado" },
    { context: "trading-pair-column", source: "Market", expected: "Par" },
    { context: "", source: "Buy / Long", expected: "Comprar / Long" },
    { context: "", source: "Market close", expected: "Fecho a mercado" },
    { context: "", source: "Size", expected: "Quantidade" },
    { context: "order-quantity", source: "Size", expected: "Quantidade" },
    {
      context: "vault-deposit-capacity",
      source: "Closed",
      expected: "Depósitos encerrados",
    },
    { context: "position-action", source: "Close", expected: "Fechar posição" },
    { context: "", source: "Last price", expected: "Último preço" },
    { context: "", source: "Limit", expected: "Limite" },
    { context: "", source: "Market", expected: "Mercado" },
    {
      context: "",
      source: "Market close · {rounded}%",
      expected: "Fecho a mercado · {rounded}%",
    },
  ],
};
