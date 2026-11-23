import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { defineConfig } from "@lingui/cli";

import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from "@sigla/i18n-locales";

// 源 catalog 的 Lingui 配置（ADR-0332 §1）：全仓**唯一**翻译源，只给 `lingui extract` 用。
//
// - 一份 catalog 收两壳渲染到的全部文案：`apps/web/src`、`apps/mobile/src`、`apps/mobile/app`，
//   加自动发现的、用了 macro 的 `contexts/*` / `packages/*` / `tooling/*` 包 src（ADR-0048 护栏：
//   绝不退回手列，手工接线漏一处 = 生产整片裸 hash id）。
// - `rootDir` 设为仓库根：`#:` 引用行写成 `apps/web/...` / `apps/mobile/...` / `contexts/...`，
//   `scripts/i18n-split.mjs` 按这个前缀把条目分发给两壳。
// - 两壳运行时 `.po` 是 `i18n:split` 的生成物；编译它们（vite 插件 / metro transformer / macro）
//   走同目录的 `lingui.shells.config.ts`，不走本文件。

const here = dirname(fileURLToPath(import.meta.url)); // packages/i18n-catalog
const repoRoot = join(here, "../..");

/** 递归判定一棵源码树是否用了 Lingui macro（决定该包 src 是否进 include）。 */
function usesLinguiMacro(dir: string): boolean {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "locales") continue;
      if (usesLinguiMacro(full)) return true;
    } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      const src = readFileSync(full, "utf8");
      if (src.includes("@lingui/react/macro") || src.includes("@lingui/core/macro")) return true;
    }
  }
  return false;
}

/**
 * 扫 contexts/* + packages/* + tooling/*，返回用了 Lingui macro 的包 src（供 include 吃）。
 *
 * `scripts/i18n-catalog-coverage.mjs` 独立重扫一遍，断言这里发现的每个包都真的在源 catalog 里
 * 留下了 `#:` 引用——两处失效模式互不遮蔽（ADR-0048 决策）。
 */
function discoverMacroPackageSources(): string[] {
  const sources: string[] = [];
  for (const bucket of ["contexts", "packages", "tooling"]) {
    const bucketDir = join(repoRoot, bucket);
    if (!existsSync(bucketDir)) continue;
    for (const pkg of readdirSync(bucketDir).sort()) {
      const srcDir = join(bucketDir, pkg, "src");
      if (!existsSync(srcDir) || !statSync(srcDir).isDirectory()) continue;
      if (!usesLinguiMacro(srcDir)) continue;
      sources.push(`<rootDir>/${bucket}/${pkg}/src`);
    }
  }
  return sources;
}

export default defineConfig({
  rootDir: repoRoot,
  // locale 全集与源 locale 来自 @sigla/i18n-locales（ADR-0094），本文件只消费。
  sourceLocale: DEFAULT_LOCALE,
  locales: [...SUPPORTED_LOCALES],
  catalogs: [
    {
      path: "<rootDir>/packages/i18n-catalog/locales/{locale}/messages",
      include: [
        "<rootDir>/apps/web/src",
        "<rootDir>/apps/mobile/src",
        "<rootDir>/apps/mobile/app",
        ...discoverMacroPackageSources(),
      ],
    },
  ],
});
