// zh-CN 译文质量规则。zh 两档没有 `reviews/<locale>.md`（它们在 `review-status.json` 里是
// `release-ready`，验收记录不走 review 稿），术语判官是 `docs/localization/glossary.csv`
// 与 `style-guides.md`。
// 规则形状见 `i18n-target-quality-locale-rules.mjs` 顶部的注释。
export const RULES = {
  label: "Simplified Chinese",
  neverTranslate: [],
  forbiddenTerms: [],
  terminologyPairs: [],
  ambiguousCopy: [
    { context: "brand-initial", source: "B", expected: "B" },
    { context: "dialog-action", source: "Close", expected: "关闭" },
    { context: "order-type", source: "Market", expected: "市价" },
    { context: "prediction-market-column", source: "Market", expected: "市场" },
    { context: "prediction-market-filter", source: "Market", expected: "市场" },
    { context: "trading-pair-column", source: "Market", expected: "交易对" },
    { context: "validator-uptime", source: "Uptime", expected: "在线率" },
    { context: "", source: "Uptime", expected: "运行时间" },
    { context: "", source: "Size", expected: "数量" },
    { context: "order-quantity", source: "Size", expected: "数量" },
    { context: "position-action", source: "Close", expected: "平仓" },
    { context: "", source: "Market", expected: "市场" },
  ],
};
