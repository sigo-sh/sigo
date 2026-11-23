import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { formatter } from "@lingui/format-po";
import { parse } from "@messageformat/parser";

import { runRatchet } from "./i18n-target-quality-ratchet.mjs";
import {
  DO_NOT_TRANSLATE_MSGIDS,
  GLOBAL_NEVER_TRANSLATE,
  LANDING_SOURCE_PREFIX,
  LOCALE_RULES,
} from "./i18n-target-quality-rules.mjs";

// landing 发布清单与支持 locale 全集的**唯一真相源**是 `packages/i18n-locales/src/index.ts`
// （ADR-0094）。那份是 `.ts`、Node 直接 import 会炸，包里因此备了 `manifest.mjs` 这个纯 Node
// 读取器（它会先剥掉数组字面量里的 `//` 注释再取值）。
//
// ⚠️ 这里必须走**算出来的文件 URL**，不能写成静态 import：
//   · 根 `package.json` 没有 `@sigla/i18n-locales` 依赖，包名解析在仓库根直接
//     `ERR_MODULE_NOT_FOUND`，而 CI 的 `i18n:target-quality` 正是从仓库根跑的；
//   · 写成静态相对路径又会被 `import-x/no-relative-packages` 在 pre-commit 的
//     `eslint --fix` 里**自动改写成包名**，于是提交后才炸（SIGLA-531 真踩过这一脚）。
//   算出来的 specifier 两边都躲开了，且不依赖 cwd。
//   `i18n-target-quality-fixtures.mjs` 里有一条静态断言钉着「本文件不得出现 `@sigla/*` 裸导入」。
const manifestUrl = pathToFileURL(
  path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    "../packages/i18n-locales/src/manifest.mjs",
  ),
).href;
const { DEFAULT_LOCALE, LANDING_READY_LOCALES, SUPPORTED_LOCALES } = await import(manifestUrl);

// `SIGLA_I18N_QUALITY_ROOT` 只服务自检（`i18n-target-quality-fixtures.mjs` 用它把闸指向
// 临时坏样本树）；日常与 CI 都走 cwd，不受影响。
const ROOT_OVERRIDE = process.env["SIGLA_I18N_QUALITY_ROOT"];
const ROOT = ROOT_OVERRIDE ?? process.cwd();
// 换根后每行日志都走 `path.relative(ROOT, …)`，输出与真跑逐字相同——不喊一声就等于
// 「审了另一棵树却打印全绿」。故只要 override 生效就先把真实根打出来。
if (ROOT_OVERRIDE !== undefined) {
  process.stdout.write(`! SIGLA_I18N_QUALITY_ROOT 生效，审计的是 ${ROOT}（非当前工作树）\n`);
}
// 只审源 catalog（ADR-0332）：两壳 .po 是它按引用行拆出的子集，译文逐条相同，不重复计数。
const CATALOGS = ["packages/i18n-catalog/locales"];

// 不带参数 = 审**全部**受支持 locale。CI 走这一支：locale 清单从 `packages/i18n-locales`
// 派生，加语言时不存在「忘了同步 workflow 参数、新语言默认裸奔」这一步（SIGLA-532）。
// 显式传 locale 仍然可用，供本地只跑一门语言、以及自检换根后跑坏样本树。
//
// 棘轮模式（SIG-164 欠账清完前的过渡闸，CI 跑这一支）：
//   --ratchet          红项按 (locale, 类别) 计数，与入库 baseline 比：任一格比 baseline 多 → 红；
//                      持平或更少 → 绿（更少时提示收紧）。欠账只许降不许升。
//   --update-baseline  把 baseline 收紧到当前计数；只降不升——某格比 baseline 多时拒写并红。
// 两者都只能审全集（不许带 locale 参数），否则「少审几个 locale」就能把计数压低。
const RATCHET = process.argv.includes("--ratchet");
const UPDATE_BASELINE = process.argv.includes("--update-baseline");
const BASELINE_PATH = path.join(ROOT, "scripts/i18n-target-quality-baseline.json");
const requestedLocales = process.argv.slice(2).filter((argument) => !argument.startsWith("--"));
if ((RATCHET || UPDATE_BASELINE) && requestedLocales.length > 0) {
  console.error("✗ --ratchet / --update-baseline 只能审全部 locale，不能带 locale 参数");
  process.exit(1);
}
const locales = requestedLocales.length > 0 ? requestedLocales : SUPPORTED_LOCALES;
if (requestedLocales.length === 0) {
  process.stdout.write(`· 未指定 locale，按 packages/i18n-locales 清单审 ${locales.length} 个\n`);
}

/** 红项明细：`{ locale, kind, message }`。 */
const failures = [];
/** (locale, 类别) → 红项数；棘轮比的就是这张表。 */
const tally = {};

/** 记一条红项：明细进 failures，计数进 tally。 */
function record(locale, kind, message) {
  failures.push({ locale, kind, message });
  tally[locale] ??= {};
  tally[locale][kind] = (tally[locale][kind] ?? 0) + 1;
}

// 规则覆盖面（双向）：
//   · 清单里的每个 target locale 都必须有规则模块——新语言加进 `packages/i18n-locales` 却没配
//     规则时，闸会明说「没人管」而不是安静放行；
//   · 反过来，规则模块也不能比清单多——删语言时留下的孤儿模块会一直被当成有效规则读进来，
//     而它审的那份 catalog 已经不存在了。
for (const locale of locales) {
  if (locale === DEFAULT_LOCALE) continue;
  if (LOCALE_RULES[locale] === undefined) {
    record(
      locale,
      "no-rules-module",
      `${locale}: 没有规则模块——请新建 scripts/i18n-target-quality-${locale.toLowerCase()}-rules.mjs ` +
        `并登记进 scripts/i18n-target-quality-locale-rules.mjs`,
    );
  }
}
// 孤儿检查只在审全集时有意义：显式传 locale 时本来就只审子集。
if (requestedLocales.length === 0) {
  for (const locale of Object.keys(LOCALE_RULES)) {
    if (SUPPORTED_LOCALES.includes(locale)) continue;
    record(
      locale,
      "orphan-rules-module",
      `${locale}: 有规则模块但已不在 packages/i18n-locales 的清单里——请删除该模块与它在 ` +
        `scripts/i18n-target-quality-locale-rules.mjs 的登记`,
    );
  }
}

function collectArguments(tokens, result = new Set()) {
  for (const token of tokens) {
    if ("arg" in token && typeof token.arg === "string") result.add(token.arg);
    if ("cases" in token) {
      for (const item of token.cases) collectArguments(item.tokens, result);
    }
  }
  return result;
}

function collectTags(message) {
  return new Set([...message.matchAll(/<\/?(\d+)>/g)].map((match) => match[1]));
}

function difference(left, right) {
  return [...left].filter((item) => !right.has(item));
}

function escapeForRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsProtectedToken(message, token) {
  return new RegExp(`(^|[^A-Za-z])${escapeForRegExp(token)}([^A-Za-z]|$)`).test(message);
}

/**
 * 译文里「这个词还在不在」。比 `containsProtectedToken` 松两处，两处都是有意的：
 *
 * - **大小写不敏感**：产品面词要求的是「别把它译掉」，不是「别改大小写」。越南语
 *   `Lệnh spot đang mở`、印尼语 `Order spot terbuka` 都保留了英文词，句中小写是那两种语言的
 *   正常写法。
 * - **只要前边界，不要后边界**：印尼语 / 马来语 / 越南语 / 土耳其语会直接给英文词根挂后缀
 *   （`spotnya` / `Vaultnya` / `Spotu`）——那同样是「没译掉」。要求后边界会把它们判成缺陷。
 *   代价是 `Long` 会被 `Longitude` 满足；那是漏报而不是误报，在这条规则上是可接受的方向。
 *
 * 源侧仍走 `containsProtectedToken`（大小写敏感 + 双边界）：`the spot price` / `cross-chain` /
 * `took too long` 里的小写是普通英文，不该被当成产品面用法。
 */
function translationKeepsTerm(message, token) {
  return new RegExp(`(^|[^A-Za-z])${escapeForRegExp(token)}`, "i").test(message);
}

/**
 * 一词多境表的内部键。分隔符用 `\u0000`：它不可能出现在 msgid / context 里，而空格会——
 * `context: ""` 配上一个以空格开头的 msgid 就能和别的行撞键。规则模块里写的是
 * `{ context, source }` 两个字段，不用手打这个不可见字符（SIGLA-530 / 536 都栽过）。
 * 不含壳：同形异义靠 `context` 区分（ADR-0332 §3），不再按 catalog 归属断言。
 */
function ambiguousKey(context, source) {
  return [context, source].join("\u0000");
}

/** 剥掉 ICU 占位符与富文本标签——占位符里的英文标识符会污染词形判据。 */
function stripMarkup(message) {
  return message.replace(/\{[^}]+\}|<[^>]+>/g, "");
}

/** 规则是否适用于这条源串。 */
function appliesToSource(rule, source) {
  if (rule.exceptSources !== undefined && Object.hasOwn(rule.exceptSources, source)) return false;
  if (rule.whenSource !== undefined && !rule.whenSource.test(source)) return false;
  if (rule.unlessSource !== undefined && rule.unlessSource.test(source)) return false;
  return true;
}

/** 字符串禁词 = 子串匹配；对象禁词 = 正则 + 可选的源串收窄。 */
function normalizeForbiddenTerm(entry) {
  if (typeof entry === "string") {
    return { label: JSON.stringify(entry), matches: (text) => text.includes(entry) };
  }
  return {
    ...entry,
    label: `${String(entry.pattern)}（${entry.reason}）`,
    matches: (text) => entry.pattern.test(text),
  };
}

const po = formatter();

/** entry 的 `#:` 引用是否**全部**落在 landing 源码里（landing 专属文案的判据）。 */
function isLandingOnly(entry) {
  const origins = entry.origin ?? [];
  return origins.length > 0 && origins.every(([file]) => file.startsWith(LANDING_SOURCE_PREFIX));
}

async function sourceFiles(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await sourceFiles(entryPath)));
    else if (/\.[cm]?[jt]sx?$/.test(entry.name)) files.push(entryPath);
  }
  return files;
}

for (const locale of locales) {
  const rules = LOCALE_RULES[locale];
  const forbiddenTerms = (rules?.forbiddenTerms ?? []).map(normalizeForbiddenTerm);
  const terminologyPairs = rules?.terminologyPairs ?? [];
  const ambiguousCopy = new Map(
    (rules?.ambiguousCopy ?? []).map((row) => [
      ambiguousKey(row.context, row.source),
      row.expected,
    ]),
  );
  // 豁免按源串登记，locale 内跨 catalog 累计（CATALOGS 现只有源 catalog 一份）。
  const seenSources = new Set();

  for (const catalogDir of CATALOGS) {
    const catalogPath = path.join(ROOT, catalogDir, locale, "messages.po");
    let catalog;
    try {
      catalog = await po.parse(await readFile(catalogPath, "utf8"));
    } catch (error) {
      record(
        locale,
        "unparsable-catalog",
        `${catalogPath}: cannot parse catalog: ${String(error)}`,
      );
      continue;
    }

    let active = 0;
    let translated = 0;
    let exempt = 0;
    for (const [id, entry] of Object.entries(catalog)) {
      if (entry.obsolete) continue;
      active += 1;
      const source = entry.message ?? id;
      const translation = entry.translation;
      const label = `${path.relative(ROOT, catalogPath)}: ${JSON.stringify(source)}`;
      seenSources.add(source);

      // 登记为「任何 locale 都不译」的条目：空 = 期望值（回退英文源），非空必须逐字等于源串。
      if (DO_NOT_TRANSLATE_MSGIDS.has(source)) {
        if (translation.length > 0 && translation !== source) {
          record(
            locale,
            "do-not-translate-translated",
            `${label}: registered as do-not-translate but was translated`,
          );
        }
        exempt += 1;
        continue;
      }

      // landing 只对 LANDING_READY_LOCALES 出产物；清单外 locale 的 landing 文案不计缺口。
      if (
        translation.length === 0 &&
        !LANDING_READY_LOCALES.includes(locale) &&
        isLandingOnly(entry)
      ) {
        exempt += 1;
        continue;
      }

      if (translation.length === 0) {
        record(locale, "missing-translation", `${label}: missing translation`);
        continue;
      }
      if (translation !== translation.trim()) {
        record(locale, "whitespace", `${label}: translation has leading or trailing whitespace`);
      }
      translated += 1;

      let sourceArgs;
      let translationArgs;
      try {
        sourceArgs = collectArguments(parse(source));
        translationArgs = collectArguments(parse(translation));
      } catch (error) {
        record(locale, "invalid-icu", `${label}: invalid ICU message: ${String(error)}`);
        continue;
      }

      const missingArgs = difference(sourceArgs, translationArgs);
      const extraArgs = difference(translationArgs, sourceArgs);
      if (missingArgs.length > 0 || extraArgs.length > 0) {
        record(
          locale,
          "placeholder-mismatch",
          `${label}: placeholder mismatch (missing: ${missingArgs.join(", ") || "-"}; extra: ${extraArgs.join(", ") || "-"})`,
        );
      }

      const sourceTags = collectTags(source);
      const translationTags = collectTags(translation);
      const missingTags = difference(sourceTags, translationTags);
      const extraTags = difference(translationTags, sourceTags);
      if (missingTags.length > 0 || extraTags.length > 0) {
        record(
          locale,
          "tag-mismatch",
          `${label}: rich-text tag mismatch (missing: ${missingTags.join(", ") || "-"}; extra: ${extraTags.join(", ") || "-"})`,
        );
      }

      // 品牌 / 代币名：大小写也是规范的一部分。
      for (const token of GLOBAL_NEVER_TRANSLATE) {
        if (!containsProtectedToken(source, token)) continue;
        if (!translation.includes(token))
          record(locale, "protected-token", `${label}: protected token ${token} changed`);
      }
      // 产品面词：源侧严格、译文侧宽松，两侧的判据差异见 `translationKeepsTerm` 的注释。
      for (const token of rules?.neverTranslate ?? []) {
        if (!containsProtectedToken(source, token)) continue;
        if (!translationKeepsTerm(translation, token)) {
          record(locale, "protected-term", `${label}: protected term ${token} was translated away`);
        }
      }

      const strippedTranslation = stripMarkup(translation);
      for (const term of forbiddenTerms) {
        if (!appliesToSource(term, source)) continue;
        if (term.matches(term.onStripped === true ? strippedTranslation : translation)) {
          record(locale, "forbidden-term", `${label}: non-local terminology ${term.label}`);
        }
      }

      if (/Z+X+Q|Q+X+Z|JUSTU|<\s*x\d+|<xa\d+|City name \(optional/i.test(translation)) {
        record(
          locale,
          "machine-artifact",
          `${label}: translation contains a machine placeholder artifact`,
        );
      }

      if (rules?.foreignScript?.test(translation) === true) {
        record(
          locale,
          "foreign-script",
          `${label}: ${rules.label} translation contains foreign-script artifacts`,
        );
      }

      for (const pair of terminologyPairs) {
        if (!appliesToSource(pair, source)) continue;
        if (pair.source.test(source) && pair.reject.test(translation)) {
          record(
            locale,
            "terminology-pair",
            `${label}: ${rules.label} terminology — ${pair.reason}`,
          );
        }
      }

      if (rules?.minimumLengthRatio !== undefined) {
        const visibleSource = stripMarkup(source).trim();
        const visibleTranslation = strippedTranslation.trim();
        if (
          visibleSource.length >= 80 &&
          visibleTranslation.length / visibleSource.length < rules.minimumLengthRatio
        ) {
          record(
            locale,
            "too-short",
            `${label}: suspiciously short translation may have dropped source meaning`,
          );
        }
      }

      const expectedTranslation = ambiguousCopy.get(ambiguousKey(entry.context ?? "", source));
      if (expectedTranslation !== undefined && translation !== expectedTranslation) {
        record(
          locale,
          "ambiguous-copy",
          `${label}: expected context-specific translation ${JSON.stringify(expectedTranslation)}`,
        );
      }
    }

    process.stdout.write(
      `✓ ${locale} ${path.relative(ROOT, catalogPath)}: ${translated}/${active - exempt} translated (${exempt} exempt)\n`,
    );
  }

  // 死豁免探针：登记过、但整个 locale 的 catalog 里都找不到那条源串 —— 规则或文案已经变了，
  // 豁免却留着。留着的豁免会静默盖住后来同名的新文案，所以按红处理，逼人删或改。
  for (const rule of [...forbiddenTerms, ...terminologyPairs]) {
    for (const [exemptSource, reason] of Object.entries(rule.exceptSources ?? {})) {
      if (seenSources.has(exemptSource)) continue;
      record(
        locale,
        "dead-exemption",
        `${locale}: 规则豁免登记的源串已不在 catalog 里，请删除：${JSON.stringify(exemptSource)}（${reason}）`,
      );
    }
  }
}

const seoFiles = [
  ...(await sourceFiles(path.join(ROOT, "apps/web/src/routes"))),
  path.join(ROOT, "apps/web/src/pages/trade/document-title/tradeSeo.ts"),
];
for (const filePath of seoFiles) {
  const source = await readFile(filePath, "utf8");
  if (!/const (?:SEO_STRINGS|TRADE_SEO_COPY)\s*=/.test(source)) continue;
  for (const locale of locales) {
    if (!source.includes(`"${locale}":`)) {
      record(
        locale,
        "missing-seo-copy",
        `${path.relative(ROOT, filePath)}: missing ${locale} SEO copy`,
      );
    }
  }
}

if (RATCHET || UPDATE_BASELINE) {
  await runRatchet({
    root: ROOT,
    baselinePath: BASELINE_PATH,
    failures,
    tally,
    update: UPDATE_BASELINE,
  });
}

if (failures.length > 0) {
  console.error(
    `\nTarget-locale quality check failed (${failures.length}):\n${failures.map((f) => f.message).join("\n")}`,
  );
  process.exit(1);
}

process.stdout.write(
  "✓ Target-locale coverage, ICU, placeholders, tags, protected terms, locale terminology, and SEO copy passed.\n",
);
