// @sigla/i18n-locales/manifest —— 给**被 node 直接执行**的消费方用的清单读取口（纯 JS，无类型）。
//
// 🔴 为什么不让它们直接 import `.` 门：那个门是 `src/index.ts`（TS 源，本包刻意不出 JS 构建物，
// 由各消费方的 bundler / tsc 消化）。bare Node 只有 ≥22.18 才默认剥类型，而本仓 `engines` 是
// `>=18`、全部 GitHub workflow 钉的是 `node-version: 20` —— 在那些环境里 `import "@sigla/i18n-locales"`
// 会直接 `ERR_UNKNOWN_FILE_EXTENSION` 炸掉构建门与 prerender 页表（本机 Node 26 上却一切正常，
// 是最典型的「只在作者机器上绿」）。
//
// 🔴 本文件**不复制清单**，而是把 `src/index.ts` 里同一份声明**读出来**：单一真相源仍是那里，
// 「加删语言只改一处」（ADR-0094）继续成立。解析不到就抛，不静默回退到空清单——
// 空清单会让产物 guard 变成恒绿的摆设。
//
// 消费方：`apps/web/vite.config.mts`（prerender 页表）、`apps/web/scripts/assert-landing-prerender.mjs`
// （产物 guard）、`apps/web/scripts/gen-sitemap/render-xml.mjs`（sitemap）。
// TS / bundler 侧的消费方一律继续走 `.` 门，别用本文件（它没有字面量类型）。
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SOURCE = join(dirname(fileURLToPath(import.meta.url)), "index.ts");
const source = readFileSync(SOURCE, "utf8");

function readStringConstant(name) {
  const matched = new RegExp(`export const ${name} = "([^"]+)"`).exec(source);
  if (!matched) throw new Error(`[i18n-locales/manifest] 在 src/index.ts 里找不到 ${name} 的声明`);
  return matched[1];
}

function readStringArrayConstant(name) {
  const matched = new RegExp(`export const ${name} = \\[([^\\]]*)\\]`).exec(source);
  if (!matched) throw new Error(`[i18n-locales/manifest] 在 src/index.ts 里找不到 ${name} 的声明`);
  // 数组字面量里允许有 `//` 注释（清单里逐条记着「凭什么进来的」），先剥掉再取字符串。
  const body = matched[1].replace(/\/\/[^\n]*/g, "");
  const values = [...body.matchAll(/"([^"]+)"/g)].map((entry) => entry[1]);
  if (values.length === 0) throw new Error(`[i18n-locales/manifest] ${name} 解析结果为空`);
  return values;
}

/** 默认 / 源 locale。 */
export const DEFAULT_LOCALE = readStringConstant("DEFAULT_LOCALE");

/**
 * 站点支持的全部 locale 标签，顺序同 `LOCALES`。
 *
 * `SUPPORTED_LOCALES` 在 `.` 门是 `LOCALES.map(…)` 派生出来的，没有数组字面量可读，
 * 所以这里直接扫 `LOCALES` 的 `lang:` 字段——真相源仍是同一处声明。
 *
 * 消费方：`scripts/i18n-target-quality.mjs`（不带参数时审全部 locale，免得新语言默认裸奔）。
 */
export const SUPPORTED_LOCALES = (() => {
  const matched = /export const LOCALES = \[([\s\S]*?)\n\] as const/.exec(source);
  if (!matched) throw new Error("[i18n-locales/manifest] 在 src/index.ts 里找不到 LOCALES 的声明");
  // 与 `readStringArrayConstant` 同样先剥 `//` 注释：注释掉一门语言就是把它删了，
  // 两个读取器对「注释掉算不算数」必须给同一个答案。
  const body = matched[1].replace(/\/\/[^\n]*/g, "");
  const values = [...body.matchAll(/lang:\s*"([^"]+)"/g)].map((entry) => entry[1]);
  if (values.length === 0) throw new Error("[i18n-locales/manifest] LOCALES 解析结果为空");
  return values;
})();

/** 已具备独立 landing 静态产物与发布质量的 locale（ADR-0105 的唯一发布资格源）。 */
export const LANDING_READY_LOCALES = readStringArrayConstant("LANDING_READY_LOCALES");

// 这条不变量 TS 侧由 `DEFAULT_LOCALE` 的字面量类型在各使用点强制；本文件没有类型，
// 故在加载时直接断，免得 Node 侧的三个消费方各自带着一个坏清单往下跑。
if (!SUPPORTED_LOCALES.includes(DEFAULT_LOCALE)) {
  throw new Error(
    `[i18n-locales/manifest] 默认 locale ${DEFAULT_LOCALE} 不在 LOCALES 里——两处解析必有一处读错了`,
  );
}
if (!LANDING_READY_LOCALES.includes(DEFAULT_LOCALE)) {
  throw new Error(
    `[i18n-locales/manifest] 默认 locale ${DEFAULT_LOCALE} 不在 LANDING_READY_LOCALES 里——` +
      "`/` 是 canonical 与 x-default，它必须恒 landing-ready（ADR-0105 决策 3）",
  );
}
