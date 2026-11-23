#!/usr/bin/env node
// i18n-target-quality-fixtures.mjs
// `i18n-target-quality.mjs` 的自检：给每一类「让闸别报」的分支各造一个坏样本，证明闸**会**红；
// 再造干净样本证明它会绿。
//
// 为什么必须有这份：豁免（landing 专属文案 / do-not-translate 登记表 / 规则级 exceptSources）
// 的作用就是「让闸别报」。一个把 origin 解析写错、于是把**所有**空 msgstr 都当成 landing 放过的闸，
// 在仓库真树上同样打印绿——绿色本身不是证据（SIGLA-531）。
//
// SIGLA-532 又加了一圈**逐 locale 的捕获率红绿环**：清单里的每个 target locale 都拿它自己的
// 规则数据造一条违规译文，断言闸真的对**那个** locale 报红。CI 从 `zh-CN zh-TW` 扩到全部 17 个
// locale 之后，「参数写对了没」这件事不能再靠人读 YAML——闸对某个 locale 静默失效与它合规，
// 在退出码上是同一个 0。
//
// 坏样本全部搭在临时目录里（`SIGLA_I18N_QUALITY_ROOT` 换根），不碰仓库真 catalog。
//
// 用法：node scripts/i18n-target-quality-fixtures.mjs
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import {
  ambiguousCopyProbe,
  exemptionFiller,
  forbiddenTermProbe,
  LONG_SOURCE,
  REGRESSION_SAMPLES,
} from "./i18n-target-quality-fixture-samples.mjs";
import {
  buildTree,
  DEFAULT_LOCALE,
  repoRoot,
  runGate,
  SOURCE_PO,
  SUPPORTED_LOCALES,
  TARGET_PO,
} from "./i18n-target-quality-fixture-tree.mjs";
import { LOCALE_RULES } from "./i18n-target-quality-rules.mjs";

const TARGET_LOCALES = SUPPORTED_LOCALES.filter((locale) => locale !== DEFAULT_LOCALE);

const cases = [
  {
    name: "干净样本：landing 空串 + do-not-translate 空串在非 landing-ready locale 上放行",
    locales: ["de-DE"],
    mutate: () => {},
    expect: (result) =>
      result.code === 0 ? null : `期望绿，实得 exit ${result.code}\n${result.output}`,
  },
  {
    // 换根后日志走 path.relative(ROOT, …)，与真跑逐字相同；不喊一声就等于「审了替身却全绿」。
    name: "换根生效时必须把真实根打出来",
    locales: ["de-DE"],
    mutate: () => {},
    expect: (result) =>
      result.output.includes("SIGLA_I18N_QUALITY_ROOT 生效")
        ? null
        : `期望打印换根提示\n${result.output}`,
  },
  {
    name: "非 landing 文案缺译仍必须红（豁免不能扩大到普通文案）",
    locales: ["de-DE"],
    mutate: (tree) => {
      tree.catalog["de-DE"] = TARGET_PO.replace('msgstr "订单已提交。"', 'msgstr ""');
    },
    expect: (result) =>
      result.code !== 0 && result.output.includes("missing translation")
        ? null
        : `期望因 missing translation 报红\n${result.output}`,
  },
  {
    name: "landing-ready locale 的 landing 缺译必须红（豁免必须按 locale 收窄）",
    locales: ["zh-CN"],
    mutate: (tree) => {
      tree.catalog["zh-CN"] = TARGET_PO;
    },
    expect: (result) =>
      result.code !== 0 && result.output.includes("missing translation")
        ? null
        : `期望 zh-CN 的 landing 空串报红\n${result.output}`,
  },
  {
    name: "do-not-translate 条目被译成别的值必须红",
    locales: ["de-DE"],
    mutate: (tree) => {
      tree.catalog["de-DE"] = TARGET_PO.replace(
        '#: apps/web/src/pages/trade/market-selector/MarketSelectorTabs.tsx:31\nmsgid "HIP-3"\nmsgstr ""',
        '#: apps/web/src/pages/trade/market-selector/MarketSelectorTabs.tsx:31\nmsgid "HIP-3"\nmsgstr "HIP-Drei"',
      );
    },
    expect: (result) =>
      result.code !== 0 && result.output.includes("do-not-translate")
        ? null
        : `期望 do-not-translate 报红\n${result.output}`,
  },
  {
    // SIGLA-532：清单里出现闸没有规则模块的 locale 时，必须明说「没人管」而不是安静放行。
    name: "没有规则模块的 locale 必须红",
    locales: ["xx-XX"],
    mutate: (tree) => {
      tree.catalog["xx-XX"] = TARGET_PO;
    },
    expect: (result) =>
      result.code !== 0 && result.output.includes("没有规则模块")
        ? null
        : `期望未登记 locale 报红\n${result.output}`,
  },
  {
    // SIGLA-532：exceptSources 是「让闸别报」的第三个分支，登记完就再没人回头看。
    // 规则改严 / 文案改词之后，留着的豁免会静默盖住后来同名的新文案，所以按红处理。
    name: "登记了却在 catalog 里找不到的规则豁免必须红",
    locales: ["th-TH"],
    mutate: (tree) => {
      tree.catalog["th-TH"] = TARGET_PO;
    },
    expect: (result) =>
      result.code !== 0 && result.output.includes("规则豁免登记的源串已不在 catalog 里")
        ? null
        : `期望死豁免报红\n${result.output}`,
  },
  {
    // SIGLA-532：一词多境表的键是 (msgctxt, msgid) 二元组。把 msgctxt 从键里漏掉，
    // 表面上仍然「有在校验」，实际会拿另一个 context 的期望值去判这一条——SIGLA-530 / 536
    // 都在这个键上栽过，所以专门用同 msgid 不同 context 的一对值钉住它。
    name: "一词多境表必须按 msgctxt 区分同名 msgid",
    locales: ["de-DE"],
    mutate: (tree) => {
      tree.catalog["de-DE"] =
        '#: apps/web/src/pages/markets/Columns.tsx:1\nmsgctxt "trading-pair-column"\nmsgid "Market"\nmsgstr "Markt"\n';
    },
    expect: (result) =>
      result.code !== 0 &&
      result.output.includes('expected context-specific translation "Handelspaar"')
        ? null
        : `期望按 trading-pair-column 的期望值报红\n${result.output}`,
  },
  {
    // 反向的一半：同 msgid 的**另一个** context 有另一个期望值。少了这条，键里丢掉 msgctxt
    // 时表仍会退化成「同 msgid 的最后一行胜出」，上一条照样绿——两个方向都钉住才判得出来。
    name: "一词多境表另一个 context 的期望值必须独立生效",
    locales: ["de-DE"],
    mutate: (tree) => {
      tree.catalog["de-DE"] =
        '#: apps/web/src/pages/trade/OrderTypeTabs.tsx:1\nmsgctxt "order-type"\nmsgid "Market"\nmsgstr "Markt"\n';
    },
    expect: (result) =>
      result.code === 0 ? null : `order-type/Market 的期望值应是 "Markt"\n${result.output}`,
  },
  {
    name: "一词多境表在正确 context 上填对值必须绿",
    locales: ["de-DE"],
    mutate: (tree) => {
      tree.catalog["de-DE"] =
        '#: apps/web/src/pages/markets/Columns.tsx:1\nmsgctxt "trading-pair-column"\nmsgid "Market"\nmsgstr "Handelspaar"\n';
    },
    expect: (result) =>
      result.code === 0 ? null : `期望绿，实得 exit ${result.code}\n${result.output}`,
  },
  {
    // SIGLA-532：产品面词的判据是「别把它译掉」，不是「别改大小写」。
    // 源侧大小写敏感（`the spot price` 里的小写 spot 不是产品面用法），译文侧不敏感。
    name: "产品面词在译文里小写保留应放行，被译掉才红",
    locales: ["id-ID"],
    mutate: (tree) => {
      tree.catalog["id-ID"] = `#: apps/web/src/pages/trade/OrderTicket.tsx:12
msgid "Spot open orders"
msgstr "Order spot terbuka"

#: apps/mobile/src/screens/trade/OrderForm.tsx:9
msgid "Spot balances"
msgstr "Saldo tunai"
`;
    },
    expect: (result) => {
      const lines = result.output.split("\n");
      const flagged = (msgid) =>
        lines.some((line) => line.includes(msgid) && line.includes("protected term Spot"));
      if (flagged('"Spot open orders"')) return `译文里小写保留的 Spot 不该报红\n${result.output}`;
      return flagged('"Spot balances"') ? null : `译掉 Spot 必须报红\n${result.output}`;
    },
  },
  {
    // 下面四条补的是「规则分支从没被坏样本走过」的洞：`foreignScript`、`minimumLengthRatio`、
    // `onStripped`、`GLOBAL_NEVER_TRANSLATE` 各自整块删掉，此前的自检照样全绿。
    name: "异文字混入必须红（foreignScript）",
    locales: ["th-TH"],
    mutate: (tree) => {
      const po = `${exemptionFiller("th-TH")}#: apps/web/src/pages/trade/OrderTicket.tsx:12\nmsgid "Order placed."\nmsgstr "คำสั่งถูกส่งแล้ว 주문"\n`;
      tree.catalog["th-TH"] = po;
    },
    expect: (result) =>
      result.code !== 0 && result.output.includes("foreign-script artifacts")
        ? null
        : `期望异文字残渣报红\n${result.output}`,
  },
  {
    name: "长句译文过短必须红（minimumLengthRatio）",
    locales: ["fr-FR"],
    mutate: (tree) => {
      const po = `#: apps/web/src/pages/trade/OrderTicket.tsx:12\nmsgid ${JSON.stringify(LONG_SOURCE)}\nmsgstr "Réglage par défaut."\n`;
      tree.catalog["fr-FR"] = po;
    },
    expect: (result) =>
      result.code !== 0 && result.output.includes("suspiciously short translation")
        ? null
        : `期望过短译文报红\n${result.output}`,
  },
  {
    name: "同一条长句译全了必须绿（过短判据不能恒红）",
    locales: ["fr-FR"],
    mutate: (tree) => {
      const po = `#: apps/web/src/pages/trade/OrderTicket.tsx:12\nmsgid ${JSON.stringify(LONG_SOURCE)}\nmsgstr "Réglage de compte par défaut où chaque actif de collatéral a un solde distinct et la marge n'est partagée qu'entre les actifs cross avec le même collatéral."\n`;
      tree.catalog["fr-FR"] = po;
    },
    expect: (result) =>
      result.code === 0 ? null : `期望绿，实得 exit ${result.code}\n${result.output}`,
  },
  {
    // ms 的印尼语词形探测走 `onStripped`：先剥掉 ICU 占位符再判词形。把印尼语词藏在占位符
    // **外面**必须抓到，藏在占位符名里则不该抓——后者是变量名，不是给用户看的文案。
    name: "印尼语词形混入必须红，占位符名里的同形字不算（onStripped）",
    locales: ["ms-MY"],
    mutate: (tree) => {
      tree.catalog["ms-MY"] =
        '#: apps/web/src/pages/trade/OrderTicket.tsx:12\nmsgid "Order placed to {akun}."\nmsgstr "Pesanan dihantar ke akun anda {akun}"\n\n' +
        '#: apps/mobile/src/screens/trade/OrderForm.tsx:9\nmsgid "Order sent to {akun}."\nmsgstr "Pesanan dihantar ke {akun}"\n';
    },
    expect: (result) => {
      const lines = result.output.split("\n");
      const flagged = (msgid) =>
        lines.some((line) => line.includes(msgid) && line.includes("印尼语词形混进马来语 catalog"));
      if (!flagged('"Order placed to {akun}."'))
        return `占位符外的印尼语词必须报红\n${result.output}`;
      return flagged('"Order sent to {akun}."')
        ? `占位符名里的同形字不该报红\n${result.output}`
        : null;
    },
  },
  {
    // 品牌 / 代币名走 GLOBAL_NEVER_TRANSLATE，与 per-locale 的产品面词是两条不同的分支。
    name: "品牌 / 代币名被译掉必须红（GLOBAL_NEVER_TRANSLATE）",
    locales: ["de-DE"],
    mutate: (tree) => {
      tree.catalog["de-DE"] =
        `#: apps/web/src/pages/trade/OrderTicket.tsx:12\nmsgid "Deposit USDC to Hyperliquid"\nmsgstr "Zahle US-Dollar-Coin bei Hyperliquid ein"\n`;
    },
    expect: (result) =>
      result.code !== 0 && result.output.includes("protected token USDC changed")
        ? null
        : `期望品牌词被译掉报红\n${result.output}`,
  },
  {
    // SIGLA-532：`portefeuille` 同时是 wallet 的错译与 portfolio 的正解，规则按源串收窄。
    // 两侧都要证：收窄不能把真缺陷一起放过。
    name: "按源串收窄的禁词：portfolio 语境放行、wallet 语境报红",
    locales: ["fr-FR"],
    mutate: (tree) => {
      tree.catalog["fr-FR"] = `#: apps/web/src/pages/portfolio/Margin.tsx:1
msgid "Portfolio Margin"
msgstr "Marge de portefeuille"

#: apps/mobile/src/screens/search/Search.tsx:1
msgid "Search by wallet address"
msgstr "Rechercher par adresse de portefeuille"
`;
    },
    expect: (result) => {
      const lines = result.output.split("\n");
      const flagged = (msgid) =>
        lines.some((line) => line.includes(msgid) && line.includes("portefeuille"));
      if (flagged('"Portfolio Margin"'))
        return `portfolio 语境的 portefeuille 不该报红\n${result.output}`;
      return flagged('"Search by wallet address"')
        ? null
        : `wallet 语境的 portefeuille 必须报红\n${result.output}`;
    },
  },
];

for (const locale of TARGET_LOCALES) {
  cases.push(...ambiguousCopyProbe(locale), ...forbiddenTermProbe(locale));
}

for (const [locale, msgid, msgstr, expected] of REGRESSION_SAMPLES) {
  cases.push({
    name: `${locale} 回归：${JSON.stringify(msgstr)} 应${expected === "red" ? "报红" : "放行"}`,
    locales: [locale],
    mutate: (tree) => {
      tree.catalog[locale] =
        `${exemptionFiller(locale)}#: apps/web/src/pages/trade/OrderTicket.tsx:12\n` +
        `msgid ${JSON.stringify(msgid)}\nmsgstr ${JSON.stringify(msgstr)}\n`;
    },
    expect: (result) => {
      const flagged = result.code !== 0;
      if (expected !== "red") return flagged ? `期望放行但报红了\n${result.output}` : null;
      if (!flagged) return `期望报红但放行了\n${result.output}`;
      // 只看退出码会把「树搭坏了」当成「规则抓到了」；要求失败行**指名这条 entry**。
      return result.output.includes(`: ${JSON.stringify(msgid)}: `)
        ? null
        : `报红了但不是因为这条 entry\n${result.output}`;
    },
  });
}

/**
 * 静态断言：闸及其规则模块不得出现 `@sigla/*` 裸导入。
 *
 * 根 `package.json` 没有 `@sigla/i18n-locales` 依赖，包名解析在仓库根必 `ERR_MODULE_NOT_FOUND`，
 * 而 CI 的 `i18n:target-quality` 正是从仓库根跑的。更阴的是：写成静态相对路径会被
 * `import-x/no-relative-packages` 在 pre-commit 的 `eslint --fix` 里自动改写成包名——
 * 提交前实跑全绿、提交后 CI 必炸（SIGLA-531 真踩过）。跨包引用只能走算出来的文件 URL。
 *
 * 扫描面按 glob 取，不写死文件名：闸的 import 图现在有 19 个模块（runner + rules +
 * locale-rules + 16 个 locale 规则模块），列表写死就会漏掉后加的那些，而自检照样打印绿。
 * 匹配式同时认静态 `from "…"`、副作用 `import "…"` 与**动态** `import("…")`——闸本身就是
 * 用 `await import()` 读 manifest 的，最可能复发的写法正是在那里填一个裸包名。
 */
function assertNoBarePackageImports() {
  const problems = [];
  const files = readdirSync(join(repoRoot, "scripts"))
    .filter((name) => /^i18n-target-quality.*\.mjs$/.test(name))
    .sort();
  // glob 空了 = 扫了个寂寞却全绿，比漏扫一个文件更糟，所以先断言它非空。
  if (files.length === 0) return ["scripts/ 下没找到任何 i18n-target-quality*.mjs，扫描面是空的"];
  for (const name of files) {
    const source = readFileSync(join(repoRoot, "scripts", name), "utf8");
    for (const match of source.matchAll(/(?:from|import)\s*\(?\s*["'](@sigla\/[^"']+)["']/g)) {
      problems.push(
        `scripts/${name}: 裸包名导入 ${match[1]}（仓库根解析不了，请改用 pathToFileURL + 相对路径）`,
      );
    }
  }
  return problems;
}

/**
 * 规则里的正则不得带 `g` / `y` 标志：`RegExp.prototype.test` 对这两种正则是**有状态的**
 * （每次调用推进 `lastIndex`），于是同一条规则会隔一条 entry 才命中一次——闸看起来在跑，
 * 捕获率却只有一半，且真跑与自检都不会有任何异常输出。
 */
function assertRuleRegexesAreStateless() {
  const problems = [];
  for (const [locale, rules] of Object.entries(LOCALE_RULES)) {
    const patterns = [
      ...(rules.foreignScript === undefined ? [] : [["foreignScript", rules.foreignScript]]),
      ...(rules.forbiddenTerms ?? [])
        .filter((entry) => typeof entry !== "string")
        .flatMap((entry) => [
          ["forbiddenTerms.pattern", entry.pattern],
          ...(entry.whenSource === undefined
            ? []
            : [["forbiddenTerms.whenSource", entry.whenSource]]),
          ...(entry.unlessSource === undefined
            ? []
            : [["forbiddenTerms.unlessSource", entry.unlessSource]]),
        ]),
      ...(rules.terminologyPairs ?? []).flatMap((pair) => [
        ["terminologyPairs.source", pair.source],
        ["terminologyPairs.reject", pair.reject],
        ...(pair.whenSource === undefined
          ? []
          : [["terminologyPairs.whenSource", pair.whenSource]]),
        ...(pair.unlessSource === undefined
          ? []
          : [["terminologyPairs.unlessSource", pair.unlessSource]]),
      ]),
    ];
    for (const [field, pattern] of patterns) {
      if (/[gy]/.test(pattern.flags)) {
        problems.push(`${locale} ${field}: ${String(pattern)} 带 g/y 标志，test() 会有状态`);
      }
    }
  }
  return problems;
}

/**
 * 覆盖面探针（SIGLA-532）：支持清单里的每个 target locale 都必须有规则模块。
 *
 * 这条是**静态**的，不依赖闸跑到那个 locale——加语言的人只改 `packages/i18n-locales`
 * 就能让自检报红，不用等 CI 跑完内容闸才发现新语言没人管。
 */
function assertEveryTargetLocaleHasRules() {
  return TARGET_LOCALES.filter((locale) => LOCALE_RULES[locale] === undefined).map(
    (locale) =>
      `${locale} 在 packages/i18n-locales 的清单里，但没有规则模块——` +
      `请建 scripts/i18n-target-quality-${locale.toLowerCase()}-rules.mjs 并登记进 locale-rules`,
  );
}

/** 不带参数跑闸时，必须把清单里的每个 locale 都审到。 */
function assertDefaultRunCoversEveryLocale() {
  const root = buildTree((tree) => {
    for (const locale of SUPPORTED_LOCALES) {
      tree.catalog[locale] = locale === DEFAULT_LOCALE ? SOURCE_PO : TARGET_PO;
    }
  });
  try {
    const { output } = runGate(root, []);
    return SUPPORTED_LOCALES.filter((locale) => !output.includes(`✓ ${locale} `)).map(
      (locale) => `不带参数跑闸时漏掉了 ${locale}`,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

let failed = 0;
for (const [name, problems] of [
  ["闸不含 @sigla/* 裸包名导入（仓库根可解析）", assertNoBarePackageImports()],
  ["清单里每个 target locale 都有规则模块", assertEveryTargetLocaleHasRules()],
  ["规则正则不带 g/y 标志（test() 无状态）", assertRuleRegexesAreStateless()],
  ["不带参数跑闸覆盖清单里的全部 locale", assertDefaultRunCoversEveryLocale()],
]) {
  if (problems.length === 0) {
    process.stdout.write(`✓ ${name}\n`);
  } else {
    failed += 1;
    process.stderr.write(`✗ ${name}\n${problems.join("\n")}\n`);
  }
}

for (const testCase of cases) {
  const root = buildTree(testCase.mutate);
  try {
    const problem = testCase.expect(runGate(root, testCase.locales));
    if (problem === null) {
      process.stdout.write(`✓ ${testCase.name}\n`);
    } else {
      failed += 1;
      process.stderr.write(`✗ ${testCase.name}\n${problem}\n`);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

if (failed > 0) {
  process.stderr.write(`\ni18n target-quality 自检失败 ${failed} 项。\n`);
  process.exit(1);
}
process.stdout.write("✓ i18n target-quality 自检全部通过。\n");
