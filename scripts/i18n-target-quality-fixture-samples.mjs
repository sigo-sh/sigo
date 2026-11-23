// `i18n-target-quality-fixtures.mjs` 的样本数据。抽出来只为让 harness 那边留在 max-lines 之内，
// 语义上仍是自检的一部分：**每加一条规则就该在这里加一行**（红样本 + 同族合法用法的绿对照）。

import { LOCALE_RULES } from "./i18n-target-quality-rules.mjs";

export const LONG_SOURCE =
  "The default account setting where each collateral asset has a separate balance and margining is only shared across cross margin assets with the same collateral.";

/**
 * SIGLA-526 那批错译的**特征串**回归环（SIGLA-532 AC 4 / 5）。
 *
 * 每条都是当时真出现过的译文；`expect: "red"` 断言闸现在会抓到它，`expect: "green"` 是同族的
 * **合法**用法——加禁词最容易犯的错是误伤，所以每条按源串收窄的规则都配一个正对照：
 * `Imposto` 之于 `Taxes`、`Pesanan` 之于 `Pesan`、几何 position 之于交易 position。
 */
export const REGRESSION_SAMPLES = [
  ["de-DE", "Order rejected", "Zurückweisung der Anordnung", "red"],
  ["de-DE", "Order entry mode", "Auftrag-Eingabemodus", "red"],
  ["tr-TR", "Place Order", "Yerleşim Emri", "red"],
  ["tr-TR", "Your Position", "Konumunuz", "red"],
  [
    "tr-TR",
    "Drag to position, then tap to place each point",
    "Konumlandırmak için sürükleyin",
    "green",
  ],
  ["ru-RU", "Order rejected", "Заказ отклонён", "red"],
  ["es-LA", "The order couldn't be modified.", "El orden no pudo ser modificado.", "red"],
  ["es-LA", "The order couldn't be modified.", "La orden no pudo ser modificada.", "green"],
  ["id-ID", "Order confirmation", "Pesan konfirmasi", "red"],
  // 本票的头号证据：这条规则一直在，只是从没跑过（`Order book unavailable` 的 id-ID 译文
  // 逐字违反 `buku pesanan`，直到 SIGLA-526 才被人眼发现）。
  ["id-ID", "Order book unavailable", "Buku pesanan tidak tersedia", "red"],
  ["ms-MY", "Order confirmation", "Pesan pengesahan", "red"],
  ["ms-MY", "Order confirmation", "Pesanan pengesahan", "green"],
  ["fil-PH", "Position", "Posicion", "red"],
  ["pt-PT", "Quick Order amount", "Imposto rápido", "red"],
  ["pt-PT", "Order Count", "Comenda", "red"],
  ["pt-PT", "Taxes", "Impostos", "green"],
  ["it-IT", "Order canceled.", "ordine annullato.", "red"],
  ["it-IT", "Order canceled.", "Ordine annullato.", "green"],
  ["fr-FR", "Order type", "Type de ordre", "red"],
  ["fr-FR", "Order type", "Type d’ordre", "green"],
];

/**
 * 该 locale 规则里登记过的 `exceptSources`，补成「英文原样」的 catalog 条目。
 *
 * 闸有一条死豁免探针：登记了却在 catalog 里找不到的豁免会报红。坏样本树只有一两条 entry，
 * 不补这些源串的话每个带豁免的 locale 都会被那条探针顶红，红绿环就分不清「规则起作用了」
 * 和「豁免过期了」。专门验探针本身的那条 case 反过来**不**补，见下。
 */
export function exemptionFiller(locale) {
  const rules = LOCALE_RULES[locale];
  const sources = new Set();
  for (const rule of [...(rules?.forbiddenTerms ?? []), ...(rules?.terminologyPairs ?? [])]) {
    if (typeof rule === "string") continue;
    for (const source of Object.keys(rule.exceptSources ?? {})) sources.add(source);
  }
  return [...sources]
    .map(
      (source) =>
        `#: apps/web/src/pages/trade/Exempt.tsx:1\nmsgid ${JSON.stringify(source)}\nmsgstr ${JSON.stringify(source)}\n\n`,
    )
    .join("");
}

/**
 * 逐 locale 的捕获率红绿环（SIGLA-532）。
 *
 * 用每个 locale **自己的** `ambiguousCopy` 头一条造样本：填对期望值必须绿、改一个字必须红。
 * 它同时钉住三件事：该 locale 真的被闸审了、它的规则表真的被加载了、一词多境表的
 * `context / msgid` 两段键真的对上了（历史上 SIGLA-530 / 536 都在这个键上栽过）。
 */
export function ambiguousCopyProbe(locale) {
  const row = LOCALE_RULES[locale]?.ambiguousCopy?.[0];
  if (row === undefined) return [];
  const entry = (expected) =>
    [
      "#: apps/web/src/pages/trade/OrderTicket.tsx:12",
      ...(row.context === "" ? [] : [`msgctxt ${JSON.stringify(row.context)}`]),
      `msgid ${JSON.stringify(row.source)}`,
      `msgstr ${JSON.stringify(expected)}`,
      "",
    ].join("\n");
  const plant = (tree, expected) => {
    // 一词多境表只按 context + msgid 断言（ADR-0332 §3）。
    tree.catalog[locale] = exemptionFiller(locale) + entry(expected);
  };
  return [
    {
      name: `${locale}：一词多境表填对期望值必须绿`,
      locales: [locale],
      mutate: (tree) => plant(tree, row.expected),
      expect: (result) =>
        result.code === 0 ? null : `期望绿，实得 exit ${result.code}\n${result.output}`,
    },
    {
      name: `${locale}：一词多境表被改坏必须红（证明这个 locale 真的在闸里）`,
      locales: [locale],
      mutate: (tree) => plant(tree, `${row.expected}-BAD`),
      expect: (result) =>
        result.code !== 0 && result.output.includes("expected context-specific translation")
          ? null
          : `期望 ${locale} 报红\n${result.output}`,
    },
  ];
}

/** 逐 locale 的禁词红绿环：拿该 locale 自己禁词表里的第一条字面量造违规译文。 */
export function forbiddenTermProbe(locale) {
  const term = (LOCALE_RULES[locale]?.forbiddenTerms ?? []).find(
    (entry) => typeof entry === "string",
  );
  if (term === undefined) return [];
  return [
    {
      name: `${locale}：禁词 ${JSON.stringify(term)} 必须被抓到`,
      locales: [locale],
      mutate: (tree) => {
        const po = `${exemptionFiller(locale)}#: apps/web/src/pages/trade/OrderTicket.tsx:12\nmsgid "Order placed."\nmsgstr ${JSON.stringify(term)}\n`;
        tree.catalog[locale] = po;
      },
      expect: (result) =>
        result.code !== 0 &&
        result.output.includes("non-local terminology") &&
        // 只看退出码 / 只看消息类型，会把「样本树没搭起来」读成「规则抓到了」。
        result.output.includes(`: ${JSON.stringify("Order placed.")}: `)
          ? null
          : `期望 ${locale} 因禁词报红\n${result.output}`,
    },
  ];
}
