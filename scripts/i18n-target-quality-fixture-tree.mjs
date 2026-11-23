// `i18n-target-quality-fixtures.mjs` 与 `i18n-target-quality-ratchet-fixtures.mjs` 共用的假仓库树：
// 坏样本搭在临时目录里，闸经 `SIGLA_I18N_QUALITY_ROOT` 换根去审，不碰仓库真 catalog。
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const GATE = join(repoRoot, "scripts/i18n-target-quality.mjs");

const manifestUrl = pathToFileURL(join(repoRoot, "packages/i18n-locales/src/manifest.mjs")).href;
export const { DEFAULT_LOCALE, SUPPORTED_LOCALES } = await import(manifestUrl);

/** 源 catalog：一条 landing 专属、一条普通文案、一条登记为 do-not-translate。 */
export const SOURCE_PO = `#: apps/web/src/pages/landing/LandingHero.tsx:58
msgid "Trade everything."
msgstr "Trade everything."

#: apps/web/src/pages/trade/OrderTicket.tsx:12
msgid "Order placed."
msgstr "Order placed."

#: apps/web/src/pages/trade/market-selector/MarketSelectorTabs.tsx:31
msgid "HIP-3"
msgstr ""
`;

/** 目标 catalog 的默认形态：三条都合规（landing 留空、普通条目有译文、HIP-3 留空）。 */
export const TARGET_PO = `#: apps/web/src/pages/landing/LandingHero.tsx:58
msgid "Trade everything."
msgstr ""

#: apps/web/src/pages/trade/OrderTicket.tsx:12
msgid "Order placed."
msgstr "订单已提交。"

#: apps/web/src/pages/trade/market-selector/MarketSelectorTabs.tsx:31
msgid "HIP-3"
msgstr ""
`;

// 闸现在直接消费 `packages/i18n-locales/src/manifest.mjs`（读的是真包，不受换根影响），
// 假树里仍放一份同值的 index.ts，保证坏样本树与真仓库对 landing-ready 的认知一致。
const LOCALES_TS = `export const LANDING_READY_LOCALES = ["en-US", "zh-CN"] as const;\n`;

/** 搭一棵可被闸读的假仓库树；`mutate` 负责把它改坏。 */
export function buildTree(mutate) {
  const root = mkdtempSync(join(tmpdir(), "i18n-target-quality-"));
  const tree = {
    root,
    // locale → 该 locale 的源 catalog 文本（ADR-0332：闸只审 packages/i18n-catalog 一份）
    catalog: { "en-US": SOURCE_PO, "zh-CN": TARGET_PO, "de-DE": TARGET_PO },
    localesTs: LOCALES_TS,
  };
  mutate(tree);

  for (const [locale, text] of Object.entries(tree.catalog)) {
    const localeDir = join(root, "packages/i18n-catalog/locales", locale);
    mkdirSync(localeDir, { recursive: true });
    writeFileSync(join(localeDir, "messages.po"), text);
  }
  // SEO 穷尽检查读这两处；本自检不针对它，给出「无 SEO 常量」的最小形态即可。
  mkdirSync(join(root, "apps/web/src/routes"), { recursive: true });
  mkdirSync(join(root, "apps/web/src/pages/trade/document-title"), { recursive: true });
  writeFileSync(join(root, "apps/web/src/pages/trade/document-title/tradeSeo.ts"), "export {};\n");
  mkdirSync(join(root, "packages/i18n-locales/src"), { recursive: true });
  writeFileSync(join(root, "packages/i18n-locales/src/index.ts"), tree.localesTs);
  // 棘轮模式读的 baseline；`tree.baseline` 不给就不落盘（测「缺 baseline」分支）。
  if (tree.baseline !== undefined) {
    mkdirSync(join(root, "scripts"), { recursive: true });
    writeFileSync(join(root, BASELINE_FILE), JSON.stringify(tree.baseline));
  }
  return root;
}

export const BASELINE_FILE = "scripts/i18n-target-quality-baseline.json";

/** 全部 locale 都合规的树（棘轮只能审全集），再由 `mutate` 改坏 / 配 baseline。 */
export function buildFullTree(mutate) {
  return buildTree((tree) => {
    for (const locale of SUPPORTED_LOCALES) {
      tree.catalog[locale] = locale === DEFAULT_LOCALE ? SOURCE_PO : TARGET_PO;
    }
    mutate(tree);
  });
}

/** de-DE 缺一条普通文案的译文 → 棘轮计数 de-DE missing-translation = 1。 */
export function withOneMissing(tree) {
  tree.catalog["de-DE"] = TARGET_PO.replace('msgstr "订单已提交。"', 'msgstr ""');
}

/** 用假树跑一次闸，返回 `{ code, output }`。 */
export function runGate(root, locales) {
  try {
    const output = execFileSync(process.execPath, [GATE, ...locales], {
      cwd: repoRoot,
      encoding: "utf8",
      env: { ...process.env, SIGLA_I18N_QUALITY_ROOT: root },
    });
    return { code: 0, output };
  } catch (error) {
    return { code: error.status ?? 1, output: `${error.stdout ?? ""}${error.stderr ?? ""}` };
  }
}
