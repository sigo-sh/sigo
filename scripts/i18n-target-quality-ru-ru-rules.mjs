// ru-RU 译文质量规则。术语判官：`docs/localization/reviews/ru-RU.md` 的 terminology baseline。
// 规则形状见 `i18n-target-quality-locale-rules.mjs` 顶部的注释。
export const RULES = {
  label: "Russian",
  neverTranslate: ["Arbitrum", "Polygon", "Ethereum", "Apple", "Google"],
  forbiddenTerms: [
    "Ближе",
    "Долго",
    "Ливър",
    "Ликвидация счета",
    "Ограничение",
    {
      // SIGLA-526 回归：`Заказ` 是消费下单，交易 order 在 catalog 里是 `Ордер`。
      // 不加 \\b：JS 的词边界只认 ASCII，西里尔字母两侧一律算边界，钉不住。
      pattern: /заказ/i,
      // `Заказ`（消费下单）在别的语境里是正解，按源串收窄到交易 order。
      whenSource: /\border(?:s|ed|ing)?\b/i,
      reason: "Заказ 是消费下单，交易 order = Ордер",
    },
    "Преступники",
    "Преступник",
    "закрытие рынка",
    "Закрытие рынка",
  ],
  terminologyPairs: [
    { source: /\bwallet\b/i, reject: /бумажник|портфел/i, reason: "wallet = кошелёк" },
    { source: /\bvaults?\b/i, reject: /хранилищ|склад/i, reason: "Vault 留英文（baseline）" },
    { source: /\bleverage\b/i, reject: /рычаг/i, reason: "leverage = кредитное плечо" },
    { source: /\bfunding\b/i, reject: /финансирован/i, reason: "funding = фандинг，不是企业融资" },
    {
      source: /\bmark price\b/i,
      reject: /марков|цена марки/i,
      reason: "mark price = маркировочная цена",
    },
    {
      source: /\b(?:fill|filled|fills)\b/i,
      reject: /заполн|наполн|пополн/i,
      reason: "fill = исполнение",
    },
    { source: /builder fee/i, reject: /строител/i, reason: "builder fee = комиссия билдера" },
    {
      source: /\bmargin\b/i,
      reject: /\bмаржина\b|марж обслуживания|маржирован/i,
      reason: "margin = маржа",
    },
    {
      source: /\b(?:long|short)\b/i,
      reject: /длинн|коротк.{0,12}штан/i,
      reason: "Long / Short 留英文",
    },
    { source: /\btrigger\b/i, reject: /выстрел|запускн|задейств/i, reason: "trigger = триггер" },
    { source: /\bspread\b/i, reject: /разниц/i, reason: "spread = спред（baseline）" },
  ],
  ambiguousCopy: [
    { context: "dialog-action", source: "Close", expected: "Закрыть" },
    { context: "order-type", source: "Limit", expected: "Лимит" },
    { context: "order-type", source: "Market", expected: "Рынок" },
    { context: "prediction-market-column", source: "Market", expected: "Рынок" },
    { context: "prediction-market-filter", source: "Market", expected: "Рынок" },
    { context: "trading-pair-column", source: "Market", expected: "Пара" },
    { context: "", source: "Buy / Long", expected: "Купить / Long" },
    { context: "", source: "Account Leverage", expected: "Кредитное плечо аккаунта" },
    { context: "", source: "Perps", expected: "Бессрочные контракты" },
    { context: "", source: "Market close", expected: "Закрытие по рынку" },
    { context: "", source: "Size", expected: "Размер" },
    { context: "order-quantity", source: "Size", expected: "Размер" },
    {
      context: "vault-deposit-capacity",
      source: "Closed",
      expected: "Приём депозитов закрыт",
    },
    {
      context: "",
      source: "Account leverage",
      expected: "Кредитное плечо аккаунта",
    },
    { context: "position-action", source: "Close", expected: "Закрыть позицию" },
    { context: "", source: "Last price", expected: "Последняя цена" },
    { context: "", source: "Limit", expected: "Лимит" },
    { context: "", source: "Market", expected: "Рынок" },
    {
      context: "",
      source: "Market close · {rounded}%",
      expected: "Закрытие по рынку · {rounded}%",
    },
    { context: "order-price", source: "Best", expected: "Лучшая цена" },
  ],
};
