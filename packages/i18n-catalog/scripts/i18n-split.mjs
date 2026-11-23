#!/usr/bin/env node
// i18n-split.mjs — 把源 catalog 按 `#:` 引用行拆成两壳的运行时 `.po`（ADR-0332 §2）。
//
// 分发规则（引用路径相对仓库根，由 lingui.config.ts 的 rootDir 保证）：
//   apps/web/**                    → web
//   apps/mobile/**                 → mobile
//   contexts/** / packages/** / tooling/** → 两边
// 一条引用落在多处就进多处。obsolete 条目只留在源 catalog 作翻译记忆，不进运行时。
// 产物写到两壳现有路径，文件头注明生成物；两壳 loader / vite 插件 / metro transformer 不改。
//
// 用法（本包目录或仓库根均可）：node packages/i18n-catalog/scripts/i18n-split.mjs
// 平常不单跑：`pnpm i18n:extract` 会在 extract 后接着跑它。
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { formatter } from "@lingui/format-po";

import { DEFAULT_LOCALE } from "@sigla/i18n-locales/manifest";

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
export const SOURCE_DIR = "packages/i18n-catalog/locales";
export const SHELL_DIRS = {
  web: "apps/web/src/locales/lingui",
  mobile: "apps/mobile/src/platform/i18n/locales",
};
const SHARED_PREFIXES = ["contexts/", "packages/", "tooling/"];

export const GENERATED_BANNER = [
  "生成物，勿手改：由 packages/i18n-catalog 的 `pnpm i18n:split` 从源 catalog 生成（ADR-0332）。",
  "改译文改 packages/i18n-catalog/locales/<locale>/messages.po，再跑 `pnpm i18n:extract`。",
];

const po = formatter();

/** 一个 `#:` 引用文件路径归哪些壳。 */
export function shellsForOrigin(file) {
  if (file.startsWith("apps/web/")) return ["web"];
  if (file.startsWith("apps/mobile/")) return ["mobile"];
  if (SHARED_PREFIXES.some((prefix) => file.startsWith(prefix))) return ["web", "mobile"];
  return [];
}

/**
 * 纯函数：源 catalog 文本 → 各壳 `.po` 文本。
 * 引用不落在任何已知前缀的激活条目会抛错（说明 include 加了新根却没登记分发规则）。
 * @param {string} sourceText
 * @param {{ locale: string, sourceLocale: string }} ctx
 * @returns {{ web: string, mobile: string }}
 */
export function splitCatalog(sourceText, ctx) {
  const catalog = po.parse(sourceText);
  /** @type {Record<"web" | "mobile", Record<string, unknown>>} */
  const parts = { web: {}, mobile: {} };
  for (const [id, entry] of Object.entries(catalog)) {
    if (entry.obsolete) continue;
    const shells = new Set((entry.origin ?? []).flatMap(([file]) => shellsForOrigin(file)));
    if (shells.size === 0) {
      throw new Error(
        `[i18n-split] ${JSON.stringify(entry.message ?? id)} 的引用 ${JSON.stringify(entry.origin)} 不落在任何壳：` +
          "lingui.config.ts 的 include 新增了根，先在 shellsForOrigin 登记分发规则",
      );
    }
    for (const shell of shells) parts[shell][id] = entry;
  }
  const render = (part) => {
    // 头部沿用源 catalog（Language / Plural-Forms 等），只在前面加生成物声明。
    const text = po.serialize(part, { ...ctx, existing: sourceText });
    return `${GENERATED_BANNER.map((line) => `# ${line}`).join("\n")}\n${text}`;
  };
  return { web: render(parts.web), mobile: render(parts.mobile) };
}

/** 读源 catalog、写两壳产物；返回写出的相对路径。 */
export function splitAll(root = REPO_ROOT) {
  const written = [];
  for (const locale of readdirSync(path.join(root, SOURCE_DIR)).sort()) {
    const sourceText = readFileSync(path.join(root, SOURCE_DIR, locale, "messages.po"), "utf8");
    const out = splitCatalog(sourceText, { locale, sourceLocale: DEFAULT_LOCALE });
    for (const [shell, dir] of Object.entries(SHELL_DIRS)) {
      const file = path.join(dir, locale, "messages.po");
      writeFileSync(path.join(root, file), out[shell]);
      written.push(file);
    }
  }
  return written;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const written = splitAll();
  process.stdout.write(`✓ i18n:split：写出 ${written.length} 个壳 catalog\n`);
}
